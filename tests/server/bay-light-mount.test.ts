import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as yaml from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { mergeSceneElements, parseOverlayFiles } from '../../server/overlay-merge.js';
import { parseElectricalPoints } from '../../shared/project-render-facts-schema.js';
import { pointInFootprint } from '../../shared/mep-hvac-lint.js';
import { buildBaySillGeometry } from '../../shared/render/BaySillGeometry.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { pointMountHostBounds, pointPlacementIndex, resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import type { FurnishingsYaml } from '../../shared/types.js';

const read = (relative: string) => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');

describe('上飘窗底面灯具宿主', () => {
  it('7 盏 bay 灯均声明真实 bay_sill、落在 footprint 内且高度等于底面', () => {
    const electrical = parseElectricalPoints(read('config/electrical.yaml'));
    const geometry = yaml.load(read('config/layout/model-geometry.yaml')) as Parameters<typeof resolveLayout>[0];
    const layout = resolveLayout(geometry);
    const overlay = mergeSceneElements(layout.walls, parseOverlayFiles());
    const bays = new Map(
      overlay.flatMap((element) => {
        if (element.type !== 'bay_sill' || !element.wallRefs) return [];
        return [[element.id, {
          sill: element.sill,
          outline: buildBaySillGeometry(element.wallRefs, layout.rooms, element.depth, element.front_path).outline,
        }]] as const;
      }),
    );
    const mounted = electrical.filter((point) => point.bay_mount !== undefined);
    assert.equal(mounted.length, 7);
    for (const point of mounted) {
      const bayId = point.bay_mount!.bay_id;
      const bay = bays.get(bayId);
      assert.ok(bay, `${point.id} 宿主 ${bayId} 不存在`);
      assert.ok(point.x !== undefined && point.z !== undefined, `${point.id} 缺 absolute x/z`);
      assert.ok(pointInFootprint({ x: point.x!, z: point.z! }, bay.outline), `${point.id} 不在 ${bayId} footprint 内`);
      assert.ok(point.height !== undefined && Math.abs(point.height - bay.sill) < 1e-9, `${point.id} 高度必须等于 ${bayId} 底面 ${bay.sill}`);
    }
  });
  it('7 盏 bay 灯均声明驱动器位置、检修路径和净距，可从底面更换', () => {
    const electrical = parseElectricalPoints(read('config/electrical.yaml'));
    const ids = [
      'light_master_bay_west_north', 'light_master_bay_west_south', 'light_master_bay_south_west',
      'light_master_bay_south_east', 'light_mbath_bay_north', 'light_mbath_bay_west', 'light_mbath_bay_corner',
    ];
    for (const id of ids) {
      const point = electrical.find((item) => item.id === id);
      assert.ok(point?.driver_service, `${id} 缺 driver_service`);
      assert.ok(point.driver_service.access.length > 0, `${id} 缺检修路径`);
      assert.ok(point.driver_service.min_service_clearance_m >= 0.3, `${id} 检修净距不足`);
      if (point.bay_mount && (id.startsWith('light_master_') || id.startsWith('light_mbath_'))) {
        assert.equal(point.driver_service.location, 'fixture_base', `${id} 驱动应可从底面更换`);
        assert.equal(point.driver_service.replaceable_from_below, true, `${id} 应声明可从底面更换`);
      }
    }
  });
  it('主卫环境灯开关在主卧面门洞西侧：整板避开洞口与 80mm 门套线，贴 w_mbath_south 南脸', () => {
    // 2026-12-06 业主裁定：开关由主卫侧门洞东墙墩挪到主卧一侧（原位开门后被门扇挡、在镜柜台面端头上方）。
    // 原「西缘避门洞、东缘避镜柜」两条断言随挪位作废。
    const electrical = parseElectricalPoints(read('config/electrical.yaml'));
    const geometry = yaml.load(read('config/layout/model-geometry.yaml')) as Parameters<typeof resolveLayout>[0];
    const layout = resolveLayout(geometry);
    const house = yaml.load(read('config/house.yaml')) as { furnishings?: FurnishingsYaml };
    const indexes = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: house.furnishings ?? {} });
    const point = electrical.find((item) => item.id === 'switch_mbath_ambient');
    assert.ok(point);
    const resolved = resolvePointPlacementInWalls(point, indexes.pointWalls!, indexes.mountHosts, pointPlacementIndex(electrical));
    assert.ok(resolved.placement && resolved.placement.kind === 'wall', '主卫开关必须沿墙解算');
    assert.equal(point.room, 'master_bedroom', '开关在主卧一侧');
    assert.equal(point.wallSide, 'south', '开关贴 w_mbath_south 南脸');
    const opening = ProjectCatalog.load('.').getWalls().find((wall) => wall.id === 'w_mbath_south')?.openings?.find((item) => item.id === 'd_mbath');
    assert.ok(opening, 'd_mbath 洞口必须存在');
    const doorWest = opening.x - opening.width / 2;
    const casing = 0.08; // 常规门套线宽上限；更宽的门套压到面板时按点位 blocker.reverses_if 处置
    const panel = { minX: resolved.placement.x - 0.043, maxX: resolved.placement.x + 0.043 };
    assert.ok(panel.maxX < doorWest - casing, `开关面板东缘进入门套线范围：${panel.maxX} >= ${doorWest - casing}`);
    assert.ok(point.height! - 0.043 > 0 && point.height! + 0.043 < 2.149, '面板须整板落在地面与主卧西飘窗上飘窗台体底面（2.149）之间');
  });
  it('主卫浴霸线控面板在南墙北脸门洞东侧墙墩：门洞以东、浴室柜台面端头上方，高 1.3m', () => {
    // 2026-12-06 业主裁定：撤无线米家面板与执行模块，保留 S2-Air 随机有线线控面板。
    // 同日业主看图后改位（原话「浴霸线控器不能放到进门右侧吗？就是洗手台那边靠门的墙体，你放马桶旁边好丑」）：
    // 由东墙马桶插座与浴室柜北缘之间挪到门所在墙的东侧墙墩；首版「马桶插座 < 面板 < 浴室柜北缘」断言随改位作废。
    const electrical = parseElectricalPoints(read('config/electrical.yaml'));
    const geometry = yaml.load(read('config/layout/model-geometry.yaml')) as Parameters<typeof resolveLayout>[0];
    const layout = resolveLayout(geometry);
    const house = yaml.load(read('config/house.yaml')) as { furnishings?: FurnishingsYaml };
    const indexes = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: house.furnishings ?? {} });
    const siblings = pointPlacementIndex(electrical);
    const panel = electrical.find((item) => item.id === 'heater_panel_mbath');
    assert.ok(panel);
    assert.equal(panel.type, 'ac_controller');
    assert.equal(panel.wall, 'w_mbath_south');
    assert.equal(panel.wallSide, 'north');
    assert.equal(panel.along, 2.02);
    assert.equal(panel.face_offset, 0);
    assert.equal(panel.height, 1.3);
    const resolved = resolvePointPlacementInWalls(panel, indexes.pointWalls!, indexes.mountHosts, siblings).placement;
    assert.ok(resolved && resolved.kind === 'wall', '主卫线控面板必须沿墙解算');
    assert.equal(resolved.x, 2.02 + 0.1804);
    assert.equal(resolved.z, 2.6025 - 0.0525);
    const opening = ProjectCatalog.load('.').getWalls().find((wall) => wall.id === 'w_mbath_south')?.openings?.find((item) => item.id === 'd_mbath');
    assert.ok(opening, 'd_mbath 洞口必须存在');
    assert.equal(opening.hinge, 'end', '门为东合页内开：门扇扫掠在洞口以西，东墙墩不在扫掠区内');
    const doorEast = opening.x + opening.width / 2;
    assert.ok(Math.abs(doorEast - 1.9504) < 1e-9, `门洞东沿应为 x=1.9504m，实际 ${doorEast}`);
    const casing = 0.08; // 常规门套线宽上限（同 switch_mbath_ambient 子测试口径）
    assert.ok(resolved.x - 0.075 > doorEast + casing + 0.05, `面板（按 0.15m 上限）西缘进入门套线：${resolved.x - 0.075} <= ${doorEast + casing + 0.05}`);
    const vanity = pointMountHostBounds(indexes.mountHosts.get('mb.washbasin_cabinet')!);
    const mirror = pointMountHostBounds(indexes.mountHosts.get('mbath.mirror_cabinet')!);
    assert.ok(vanity && mirror, '主卫浴室柜与镜柜宿主必须存在');
    assert.ok(Math.abs(mirror.minX - 2.4905) < 1e-9, `镜柜前沿应为 x=2.4905m，实际 ${mirror.minX}`);
    assert.ok(resolved.x + 0.075 < mirror.minX - 0.1, `面板（按 0.15m 上限）东缘离镜柜端板不足 0.10m：${resolved.x + 0.075} >= ${mirror.minX - 0.1}`);
    assert.ok(Math.abs(vanity.minX - 2.1605) < 1e-9 && Math.abs(vanity.maxZ - 2.55) < 1e-9, `浴室柜应抵南墙：x[${vanity.minX},${vanity.maxX}] z[${vanity.minZ},${vanity.maxZ}]`);
    assert.ok(resolved.x > vanity.minX && resolved.x - 0.075 < vanity.minX, '面板应在浴室柜西南角上方（跨越柜西沿）');
    // 浴室柜台面顶 0.81m（FixtureFactory mb_washbasin_cabinet countertop：y=0.79、厚 0.04）。
    assert.ok(panel.height - 0.075 > 0.81 + 0.3, '面板下沿应高出浴室柜台面（0.81m）0.30m 以上');
  });
  it('客卫浴霸线控面板在西墙东脸：位于门扇扫掠区北侧，高 1.3m', () => {
    const electrical = parseElectricalPoints(read('config/electrical.yaml'));
    const geometry = yaml.load(read('config/layout/model-geometry.yaml')) as Parameters<typeof resolveLayout>[0];
    const layout = resolveLayout(geometry);
    const house = yaml.load(read('config/house.yaml')) as { furnishings?: FurnishingsYaml };
    const indexes = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: house.furnishings ?? {} });
    const panel = electrical.find((item) => item.id === 'heater_panel_gbath');
    assert.ok(panel);
    assert.equal(panel.type, 'ac_controller');
    assert.equal(panel.wall, 'w_gbath_west');
    assert.equal(panel.wallSide, 'east');
    assert.equal(panel.along, 1.7225);
    assert.equal(panel.face_offset, 0);
    assert.equal(panel.height, 1.3);
    const resolved = resolvePointPlacementInWalls(panel, indexes.pointWalls!, indexes.mountHosts, pointPlacementIndex(electrical)).placement;
    assert.ok(resolved && resolved.kind === 'wall', '客卫线控面板必须沿墙解算');
    assert.equal(resolved.x, 5.8154);
    assert.equal(resolved.z, 3.08);
    // 当前夹具的 d_gbath 已落在 w_gbath_south_entry：西合页内开 0.8m 门扇的扫掠北界为 z=3.2975。
    // 面板中心 z=3.08 在该北界以北；用实际门扇包络钉值，不沿用任务书里旧墙段的约 3.24m 近似。
    const doorWall = ProjectCatalog.load('.').getWalls().find((wall) => wall.openings?.some((item) => item.id === 'd_gbath'));
    assert.ok(doorWall, 'd_gbath 洞口必须存在');
    assert.equal(doorWall.z1, doorWall.z2, '门洞应为水平墙上的南北向内开门');
    const opening = doorWall.openings!.find((item) => item.id === 'd_gbath')!;
    assert.equal(opening.swing, 'inward');
    assert.equal(opening.hinge, 'start');
    assert.equal(opening.door_leaf_width, 0.8);
    const hingeX = opening.x! - opening.width / 2;
    const sweepNorthZ = opening.z! - opening.door_leaf_width!;
    assert.ok(Math.abs(resolved.x - hingeX) < 1e-9, '面板应位于门扇西合页沿位');
    assert.ok(Math.abs(sweepNorthZ - 3.2975) < 1e-9, `门扇扫掠北界应为 3.2975m，实际 ${sweepNorthZ}`);
    assert.ok(resolved.z < sweepNorthZ, '线控面板必须位于门扇扫掠区北侧');
  });
  it('主卫三灯硬限制 24°，北灯保守光束包络不覆盖马桶', () => {
    const electrical = parseElectricalPoints(read('config/electrical.yaml'));
    const geometry = yaml.load(read('config/layout/model-geometry.yaml')) as Parameters<typeof resolveLayout>[0];
    const layout = resolveLayout(geometry);
    const house = yaml.load(read('config/house.yaml')) as { furnishings?: FurnishingsYaml };
    const indexes = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: house.furnishings ?? {} });
    const toiletHost = indexes.mountHosts.get('mbath.toilet');
    assert.ok(toiletHost, '马桶宿主必须存在');
    const toilet = pointMountHostBounds(toiletHost);
    assert.ok(toilet, '马桶 AABB 必须可解');
    for (const id of ['light_mbath_bay_north', 'light_mbath_bay_west', 'light_mbath_bay_corner']) {
      const point = electrical.find((item) => item.id === id);
      assert.ok(point);
      assert.equal(point.beam_angle_deg, 24, `${id} 光束角必须硬限制 24°`);
    }
    const north = electrical.find((item) => item.id === 'light_mbath_bay_north')!;
    const dx = Math.max(toilet.minX - north.x!, 0, north.x! - toilet.maxX);
    const dz = Math.max(toilet.minZ - north.z!, 0, north.z! - toilet.maxZ);
    const distance = Math.hypot(dx, dz);
    const conservativeRadius = (north.height! - 0.45) * Math.tan((north.beam_angle_deg! * Math.PI) / 180);
    assert.ok(conservativeRadius < distance - 0.05, `北灯保守光束覆盖马桶：radius=${conservativeRadius} distance=${distance}`);
  });
});
