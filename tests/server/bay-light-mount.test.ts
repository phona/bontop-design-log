import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as yaml from 'js-yaml';
import { resolveLayout } from '../../server/layout-resolver.js';
import { mergeSceneElements, parseOverlayFiles } from '../../server/overlay-merge.js';
import { parseElectricalPoints } from '../../shared/project-render-facts-schema.js';
import { pointInFootprint } from '../../shared/mep-hvac-lint.js';
import { buildBaySillGeometry } from '../../shared/render/BaySillGeometry.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { pointMountHostBounds, pointPlacementIndex, resolvePointPlacementInWalls } from '../../shared/point-placement.js';
import type { FurnishingsYaml } from '../../shared/types.js';

const read = (relative: string) => readFileSync(new URL(`../../${relative}`, import.meta.url), 'utf8');

describe('上飘窗底面灯具宿主', () => {
  it('9 盏 bay 灯均声明真实 bay_sill、落在 footprint 内且高度等于底面', () => {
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
    assert.equal(mounted.length, 9);
    for (const point of mounted) {
      const bayId = point.bay_mount!.bay_id;
      const bay = bays.get(bayId);
      assert.ok(bay, `${point.id} 宿主 ${bayId} 不存在`);
      assert.ok(point.x !== undefined && point.z !== undefined, `${point.id} 缺 absolute x/z`);
      assert.ok(pointInFootprint({ x: point.x!, z: point.z! }, bay.outline), `${point.id} 不在 ${bayId} footprint 内`);
      assert.ok(point.height !== undefined && Math.abs(point.height - bay.sill) < 1e-9, `${point.id} 高度必须等于 ${bayId} 底面 ${bay.sill}`);
    }
  });
  it('13 盏新灯均声明驱动器位置、检修路径和净距，bay 灯可从底面更换', () => {
    const electrical = parseElectricalPoints(read('config/electrical.yaml'));
    const ids = [
      'light_kitchen_main_1', 'light_kitchen_main_2', 'light_kitchen_main_3', 'light_kitchen_main_4',
      'light_kitchen_bay_1', 'light_kitchen_bay_2',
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
  it('主卫开关 86mm 面板完整避开门洞与镜柜', () => {
    const electrical = parseElectricalPoints(read('config/electrical.yaml'));
    const geometry = yaml.load(read('config/layout/model-geometry.yaml')) as Parameters<typeof resolveLayout>[0];
    const layout = resolveLayout(geometry);
    const house = yaml.load(read('config/house.yaml')) as { furnishings?: FurnishingsYaml };
    const indexes = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: house.furnishings ?? {} });
    const point = electrical.find((item) => item.id === 'switch_mbath_ambient');
    assert.ok(point);
    const resolved = resolvePointPlacementInWalls(point, indexes.pointWalls!, indexes.mountHosts, pointPlacementIndex(electrical));
    assert.ok(resolved.placement && resolved.placement.kind === 'wall', '主卫开关必须沿墙解算');
    const panel = { minX: resolved.placement.x - 0.043, maxX: resolved.placement.x + 0.043 };
    const opening = layout.walls.find((wall) => wall.id === 'w_mbath_south')?.openings?.find((item) => item.id === 'd_mbath');
    assert.ok(opening, 'd_mbath 洞口必须存在');
    const doorEdge = opening.x + opening.width / 2;
    const mirrorHost = indexes.mountHosts.get('mbath.mirror_cabinet');
    assert.ok(mirrorHost, '镜柜宿主必须存在');
    const mirror = pointMountHostBounds(mirrorHost);
    assert.ok(mirror, '镜柜 AABB 必须可解');
    assert.ok(panel.minX > doorEdge + 0.01, `开关面板西缘侵入门洞：${panel.minX} <= ${doorEdge}`);
    assert.ok(panel.maxX < mirror.minX - 0.01, `开关面板东缘侵入镜柜：${panel.maxX} >= ${mirror.minX}`);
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
