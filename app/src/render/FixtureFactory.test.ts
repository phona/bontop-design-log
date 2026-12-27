import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import * as appCeiling from './CeilingZoneBuilder.js';
import * as appFixtures from './FixtureFactory.js';
import * as appUv from './uv-utils.js';
import * as sharedCeiling from '@shared/render/CeilingZoneBuilder';
import * as sharedFixtures from '@shared/render/FixtureFactory';
import { buildScene } from '@shared/render/SceneBuilder';
import type { FurnishingItem } from '@shared/types';
import * as sharedUv from '@shared/render/uv-utils';
import {
  buildBathSideCabinetRun,
  buildCabinetBase,
  buildCondensateAcOutlet,
  buildCondensateServiceChase,
  buildCondensateWardrobeEntry,
  buildEntryHalfHeightCabinet,
  buildFixture,
  buildKitchenCabinetRun,
  buildVanity,
  buildWardrobe180,
  getRecipeTypes,
} from './FixtureFactory.js';
import { buildCondensateChain } from '@shared/condensate-chain';

describe('shared render compatibility entries', () => {
  it('resolve App compatibility exports to the shared implementations', () => {
    expect(appFixtures.buildFixture).toBe(sharedFixtures.buildFixture);
    expect(appFixtures.buildWardrobe180).toBe(sharedFixtures.buildWardrobe180);
    expect(appFixtures.buildBathSideCabinetRun).toBe(sharedFixtures.buildBathSideCabinetRun);
    expect(appFixtures.buildCabinetBase).toBe(sharedFixtures.buildCabinetBase);
    expect(appFixtures.buildKitchenCabinetRun).toBe(sharedFixtures.buildKitchenCabinetRun);
    expect(appFixtures.getRecipeTypes).toBe(sharedFixtures.getRecipeTypes);
    expect(appCeiling.buildCeilingZone).toBe(sharedCeiling.buildCeilingZone);
    expect(appUv.scalePlaneUvToMeters).toBe(sharedUv.scalePlaneUvToMeters);
    expect(appUv.scaleBoxUvToMeters).toBe(sharedUv.scaleBoxUvToMeters);
  });
});

function fixtureSize(type: string): THREE.Vector3 {
  const fixture = buildFixture(type);
  expect(fixture).not.toBeNull();
  fixture!.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(fixture!).getSize(new THREE.Vector3());
}

describe('training fixtures', () => {
  it('registers and builds every training fixture with readable dimensions', () => {
    const expected: Record<string, [number, number, number]> = {
      squat_rack: [1.515, 2.25, 1.19],
      barbell_olympic: [2.20, 0.11, 0.11],
      weight_plate_set: [0.63, 0.087, 0.42],
      bench_adjustable: [1.24, 0.63, 0.55],
      rubber_training_mat: [1.80, 0.047, 1.60],
      low_weight_storage: [0.95, 0.805, 0.42],
      low_room_cabinet: [0.405, 0.80, 1.20],
    };
    for (const [type, [x, y, z]] of Object.entries(expected)) {
      expect(getRecipeTypes()).toContain(type);
      const fixture = buildFixture(type);
      expect(fixture).not.toBeNull();
      const size = fixtureSize(type);
      expect(size.x).toBeCloseTo(x, 2);
      expect(size.y).toBeCloseTo(y, 2);
      expect(size.z).toBeCloseTo(z, 2);
    }
  });

  it('exposes two contrasting safety arms projecting in reversed local +Z direction', () => {
    const rack = buildFixture('squat_rack')!;
    const safetyBars = rack.children.filter((child) => child.userData.materialRole === 'safety_bar');

    expect(safetyBars).toHaveLength(2);
    expect(safetyBars.map((child) => child.userData.part)).toEqual(['safety-bar-lower', 'safety-bar-upper']);
    expect(safetyBars.every((child) => child instanceof THREE.Mesh && child.geometry.type === 'BoxGeometry')).toBe(true);
    for (const bar of safetyBars) {
      const geometry = (bar as THREE.Mesh).geometry as THREE.BoxGeometry;
      geometry.computeBoundingBox();
      const size = geometry.boundingBox!.getSize(new THREE.Vector3());
      expect(size.x).toBeCloseTo(0.07, 5);
      expect(size.y).toBeCloseTo(0.07, 5);
      expect(size.z).toBeCloseTo(0.98, 5);
      expect(size.z).toBeGreaterThan(size.x);
    }
    expect(safetyBars.map((child) => child.position.y)).toEqual([0.82, 0.98]);
    expect(safetyBars.map((child) => child.position.x)).toEqual([-0.54, 0.54]);
    expect(safetyBars.every((child) => child.position.z === 0.11)).toBe(true);
    expect(safetyBars.every((child) => {
      const geometry = (child as THREE.Mesh).geometry as THREE.BoxGeometry;
      geometry.computeBoundingBox();
      const halfLength = geometry.boundingBox!.getSize(new THREE.Vector3()).z / 2;
      expect(child.position.z - halfLength).toBeCloseTo(-0.38, 5);
      expect(child.position.z + halfLength).toBeCloseTo(0.60, 5);
      return true;
    })).toBe(true);
    expect(safetyBars.every((child) => {
      const material = (child as THREE.Mesh).material;
      return material instanceof THREE.MeshStandardMaterial && material.color.getHexString() === 'd05a35';
    })).toBe(true);
    expect(rack.children.some((child) => child.userData.part === 'safety-pin-left')).toBe(false);
    expect(rack.children.some((child) => child.userData.part === 'safety-pin-right')).toBe(false);
  });

  it('exposes rack-mounted plates plus explicit bench frame details', () => {
    expect(buildFixture('barbell_olympic')!.children.some((child) => child.userData.part === 'bar-shaft')).toBe(true);
    const rack = buildFixture('squat_rack')!;
    const rackPlates = rack.children.filter((child) => child.userData.materialRole === 'weight_plate');
    expect(rackPlates).toHaveLength(6);
    expect(rackPlates.map((child) => child.userData.part)).toEqual([
      'rack-plate-left-large', 'rack-plate-left-medium', 'rack-plate-left-small',
      'rack-plate-right-large', 'rack-plate-right-medium', 'rack-plate-right-small',
    ]);
    expect(rackPlates.every((child) => child instanceof THREE.Mesh && child.geometry.type === 'CylinderGeometry' && child.position.y > 0.1)).toBe(true);
    expect(rackPlates.map((child) => child.position.x)).toEqual([-0.64, -0.69, -0.735, 0.64, 0.69, 0.735]);

    const bench = buildFixture('bench_adjustable')!;
    expect(bench.children.some((child) => child.userData.part === 'back-pad')).toBe(true);
    for (const part of ['front-leg', 'rear-leg', 'front-base', 'rear-base']) {
      const mesh = bench.children.find((child) => child.userData.part === part);
      expect(mesh).toBeDefined();
      expect(mesh).toBeInstanceOf(THREE.Mesh);
      expect((mesh as THREE.Mesh).geometry.type).toBe('BoxGeometry');
      expect(mesh!.position.y).toBeLessThan(0.3);
    }
    expect(bench.children.filter((child) => child.userData.materialRole === 'weight_plate')).toHaveLength(0);
    expect(buildFixture('low_weight_storage')!.children.filter((child) => child.userData.materialRole === 'shelf')).toHaveLength(2);
    const roomCabinet = buildFixture('low_room_cabinet')!;
    expect(roomCabinet.children.filter((child) => child.userData.materialRole === 'door_front')).toHaveLength(2);
    expect(roomCabinet.children.filter((child) => child.userData.materialRole === 'drawer_front')).toHaveLength(2);
    expect(roomCabinet.children.some((child) => child.userData.materialRole === 'countertop')).toBe(true);
    expect(roomCabinet.children.some((child) => child.userData.materialRole === 'plinth')).toBe(true);
    expect(roomCabinet.children.some((child) => child.userData.materialRole === 'hardware')).toBe(true);
    expect(roomCabinet.children.some((child) => child.userData.materialRole === 'weight_plate')).toBe(false);

    // Local -X is the cabinet front; rotation=0° maps it to world -X (west/interior).
    const front = new THREE.Vector3(-1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(0));
    expect(front.x).toBeCloseTo(-1, 5);
    expect(front.z).toBeCloseTo(0, 5);
    expect(buildFixture('weight_plate_set')!.children.filter((child) => child.userData.materialRole === 'weight_plate')).toHaveLength(3);
  });
});

describe('entry storage fixtures', () => {
  it('builds the parameterized entry cabinet with a 2.50m fluted-glass screen', () => {
    const cabinet = buildEntryHalfHeightCabinet({ width: 1.46, depth: 0.45, cabinetHeight: 1.05, screenTop: 2.50 });
    cabinet.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(cabinet).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(1.49, 6);
    expect(size.y).toBeCloseTo(2.50, 6);
    expect(size.z).toBeCloseTo(0.47, 6);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'door_front')).toHaveLength(3);
    const drawers = cabinet.children.filter((child) => child.userData.materialRole === 'drawer_front');
    expect(drawers).toHaveLength(3);
    expect(drawers.every((child) => child.position.z < 0)).toBe(true);
    for (const drawer of drawers) expect(drawer.position.z).toBeCloseTo(-0.216, 6);
    const eastBand = cabinet.children.find((child) => child.userData.part === 'east-top-band')!;
    expect(eastBand.userData.materialRole).toBe('cabinet_body');
    expect(eastBand.position.z).toBeCloseTo(0.216, 6);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'door_seam')).toHaveLength(4);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'walnut_panel')).toHaveLength(2);
    expect(cabinet.children.find((child) => child.userData.part === 'walnut-side-south')!.position.x).toBeLessThan(0);
    expect(cabinet.children.find((child) => child.userData.part === 'walnut-side-north')!.position.x).toBeGreaterThan(0);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'screen_frame')).toHaveLength(4);
    expect(cabinet.children.find((child) => child.userData.part === 'screen-post-south')!.position.x).toBeLessThan(0);
    expect(cabinet.children.find((child) => child.userData.part === 'screen-post-north')!.position.x).toBeGreaterThan(0);
    expect(cabinet.children.some((child) => child.userData.part === 'west-fixed-panel' && child.userData.materialRole === 'back_panel')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.part === 'countertop')).toBe(true);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'hardware')).toHaveLength(0);

    const glass = cabinet.children.find((child) => child.userData.materialRole === 'fluted_glass') as THREE.Mesh;
    expect(glass.userData.glassPaneWidth).toBeCloseTo(1.42, 6); // 2026-12-24 细黑框立柱30→20mm，玻璃净宽1.46-2×0.02
    expect(glass.material).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect((glass.material as THREE.MeshPhysicalMaterial).transmission).toBe(0);
    expect((glass.material as THREE.MeshPhysicalMaterial).opacity).toBeCloseTo(0.45, 6); // 暖白长虹半透明（透光不透影），旧冷蓝0.3作废

    // 柜底灯带 2026-12-19 业主裁定取消：模型不得再建 LED 条（旧断言钉的是已取消构造）。
    const leds = cabinet.children.filter((child) => child.userData.materialRole === 'led_strip') as THREE.Mesh[];
    expect(leds).toHaveLength(0);
  });

  it('screen: false builds only the double-sided cabinet body, no screen parts (2026-12-25 体验方案取消屏风)', () => {
    const cabinet = buildEntryHalfHeightCabinet({ width: 1.46, depth: 0.45, cabinetHeight: 1.05 });
    cabinet.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(cabinet).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(1.49, 6);
    expect(size.y).toBeCloseTo(1.05, 6);
    expect(size.z).toBeCloseTo(0.47, 6);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'screen_frame')).toHaveLength(0);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'fluted_glass')).toHaveLength(0);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'door_front')).toHaveLength(3);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'drawer_front')).toHaveLength(3);
    expect(cabinet.children.some((child) => child.userData.part === 'countertop')).toBe(true);
    // 声明纪律：screen:false 与 screen_top 并存即抛；两者皆缺也抛（不静默丢屏风）。
    const base: FurnishingItem = {
      type: 'entry_half_height_cabinet', id: 'ld.entry_half_height_cabinet',
      support: { kind: 'floor' }, x: 11.3604, z: 3.38, rotation: 90,
      width: 1.46, depth: 0.45, cabinetHeight: 1.05,
    };
    expect(() => sharedFixtures.buildFurnishingModel({ ...base, screen: false, screen_top: { ceiling_zone: 'ceiling_entry_foyer' } })).toThrow(/screen: false/);
    expect(() => sharedFixtures.buildFurnishingModel({ ...base })).toThrow(/screen_top/);
    expect(sharedFixtures.buildFurnishingModel({ ...base, screen: false })).not.toBeNull();
  });

  it('builds entry_furring_wall with hidden_faces removed from the box geometry (共面接缝去面)', () => {
    // 两件假墙家具（config/house.yaml 口径）：封头 hidden_faces [east]、南板 [west]——
    // 共面拼接处（x=11.1055）的内侧接触面不生成三角形，消除交界处抗锯齿混色细线。
    const capWest: FurnishingItem = {
      type: 'entry_furring_wall', id: 'ld.entry_furring_wall_cap_west',
      support: { kind: 'floor' }, x: 10.9855, z: 2.535, rotation: 0,
      width: 0.24, depth: 0.17, cabinetHeight: 2.78,
      hidden_faces: ['east'],
    };
    const southBoard: FurnishingItem = {
      type: 'entry_furring_wall', id: 'ld.entry_furring_wall_south',
      support: { kind: 'floor' }, x: 11.35545, z: 2.595, rotation: 0,
      width: 0.4999, depth: 0.05, cabinetHeight: 2.78,
      hidden_faces: ['west'],
    };
    for (const [item, hiddenNormalX] of [[capWest, 1], [southBoard, -1]] as const) {
      const model = sharedFixtures.buildFurnishingModel(item);
      expect(model).not.toBeNull();
      const mesh = model!.children[0] as THREE.Mesh;
      expect(mesh.userData.part).toBe('furring-board');
      expect(mesh.geometry.getIndex()!.count, `${item.id} 少一面 = 少 2 三角形`).toBe(30);
      const normals = mesh.geometry.getAttribute('normal');
      const xs = new Set<number>();
      for (let v = 0; v < normals.count; v++) {
        const i = mesh.geometry.getIndex()!.getX(v);
        xs.add(Math.round(normals.getX(i)));
      }
      expect(xs.has(hiddenNormalX), `${item.id} 不得再有 x=${hiddenNormalX} 的内侧面`).toBe(false);
      expect(xs.has(-hiddenNormalX), `${item.id} 对侧面必须保留`).toBe(true);
      // AABB 不变（顶点属性保留，只删索引）：盒尺寸照声明
      mesh.updateMatrixWorld(true);
      const size = new THREE.Box3().setFromObject(mesh).getSize(new THREE.Vector3());
      expect(size.x).toBeCloseTo(item.width ?? 0, 6);
      expect(size.y).toBeCloseTo(item.cabinetHeight ?? 0, 6);
      expect(size.z).toBeCloseTo(item.depth ?? 0, 6);
    }
    // 未声明 hidden_faces 仍全画 12 三角形（缺省行为不变）
    const plain = sharedFixtures.buildFurnishingModel({ ...capWest, hidden_faces: undefined });
    expect((plain!.children[0] as THREE.Mesh).geometry.getIndex()!.count).toBe(36);
  });

  it('routes furniture glass through the registered material provider on every scene build', () => {
    const item: FurnishingItem = {
      type: 'entry_half_height_cabinet',
      id: 'ld.entry_half_height_cabinet',
      support: { kind: 'floor' },
      x: 11.3604,
      z: 3.38,
      rotation: 90,
      width: 1.46,
      depth: 0.45,
      cabinetHeight: 1.05,
      screen_top: { ceiling_zone: 'ceiling_entry_foyer' },
    };
    const glassMaterial = new THREE.MeshPhysicalMaterial({ transparent: true, opacity: 0.3 });
    const result = buildScene({
      rooms: [{ id: 'entry_garden', name: '入户花园', x: 11.9, z: 3.2, width: 2.0, depth: 2.0, height: 2.9, type: 'public', boundary_count: 4 }],
      walls: [],
      elements: [],
      ceilingZones: [{ id: 'ceiling_entry_foyer', room: 'entry_garden', type: 'drop', thickness: 0.40, area: [10.9855, 2.155, 12.8855, 4.267] }],
      furnishings: { living_dining: [item] },
      options: {
        materialProvider: {
          furnitureGlass: ({ paneWidth }) => {
            expect(paneWidth).toBeCloseTo(1.42, 6);
            return glassMaterial;
          },
        },
      },
    });
    expect(result.report.placementDiagnostics).toEqual([]);
    const furniture = result.index.furnitureMeshes.find((group) => group.userData.objectId === item.id);
    expect(furniture).toBeDefined();
    const glass = furniture!.children.find((child) => child.userData.materialRole === 'fluted_glass') as THREE.Mesh;
    expect(glass.material).toBe(glassMaterial);
  });

  it('keeps the garden station with a freestanding pegboard', () => {
    const station = buildFixture('garden_entry_station')!;
    const size = fixtureSize('garden_entry_station');
    expect(size.x).toBeCloseTo(1.16, 2);
    expect(size.y).toBeCloseTo(1.85, 2);
    expect(size.z).toBeCloseTo(0.38, 2);
    expect(station.children.filter((child) => child.userData.materialRole === 'door_front')).toHaveLength(3);
    expect(station.children.filter((child) => child.userData.materialRole === 'cabinet_foot')).toHaveLength(4);
    expect(station.children.some((child) => child.userData.part === 'pegboard-back')).toBe(true);
    expect(station.children.some((child) => child.userData.materialRole === 'countertop')).toBe(true);
    expect(station.children.filter((child) => child.userData.materialRole === 'hardware')).toHaveLength(3);
  });

  it('keeps the count-only shoe cabinet recipe cabinet-like without changing its footprint', () => {
    const cabinet = buildFixture('shoe_cabinet')!;
    const size = fixtureSize('shoe_cabinet');
    expect(size.x).toBeCloseTo(1.5, 2);
    expect(size.y).toBeCloseTo(2.30, 2);
    expect(size.z).toBeCloseTo(0.35, 2);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'door_front')).toHaveLength(4);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'door_seam')).toHaveLength(2);
    expect(cabinet.children.some((child) => child.userData.materialRole === 'back_panel')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.materialRole === 'plinth')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.materialRole === 'hardware')).toBe(true);
  });

  it('builds the bookshelf as an open shelving unit rather than a solid box', () => {
    const bookshelf = buildFixture('bookshelf')!;
    const size = fixtureSize('bookshelf');
    expect(size.x).toBeCloseTo(0.8, 2);
    expect(size.y).toBeCloseTo(1.8, 2);
    expect(size.z).toBeCloseTo(0.3, 2);
    expect(bookshelf.children).toHaveLength(9);
    expect(bookshelf.children.filter((child) => child.userData.materialRole === 'shelf')).toHaveLength(4);
    expect(bookshelf.children.some((child) => child.userData.part === 'back-panel')).toBe(true);
    expect(bookshelf.children.every((child) => child.userData.part && child.userData.materialRole)).toBe(true);
  });
});

describe('kitchen cabinet runs', () => {
  it('builds a continuous base cabinet and quartz countertop from declared dimensions', () => {
    const cabinet = buildKitchenCabinetRun({ length: 3.6, depth: 0.6 });
    cabinet.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(cabinet);
    const size = box.getSize(new THREE.Vector3());

    expect(size.x).toBeCloseTo(3.64, 2);
    expect(size.y).toBeCloseTo(0.89, 2);
    expect(size.z).toBeCloseTo(0.64, 2);
    expect(cabinet.children.some((child) => child.userData.surface === 'countertop')).toBe(true);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'door_front')).toHaveLength(6);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'drawer_front')).toHaveLength(1);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'door_seam')).toHaveLength(5);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'hardware')).toHaveLength(1);
    expect(cabinet.children.some((child) => child.userData.part === 'plinth')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.part === 'end-panel-left')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.part === 'end-panel-right')).toBe(true);
  });

  it('builds a parameterized cabinet_base with exact declared envelope and south-facing front after rotation', () => {
    const cabinet = buildCabinetBase({ width: 0.40, depth: 0.665, cabinetHeight: 0.86 });
    cabinet.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(cabinet);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(0.40, 6);
    expect(size.y).toBeCloseTo(0.86, 6);
    expect(size.z).toBeCloseTo(0.665, 6);
    expect(cabinet.children.some((child) => child.userData.part === 'plinth')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.materialRole === 'drawer_front')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.materialRole === 'door_front')).toBe(true);
    const front = cabinet.children.find((child) => child.userData.materialRole === 'door_front')!;
    expect(new THREE.Box3().setFromObject(front).max.z).toBeLessThanOrEqual(0);
  });

  it('opens an oven cavity through the carcass while keeping the countertop continuous', () => {
    const cabinet = buildKitchenCabinetRun({
      length: 0.60, depth: 0.60, cabinetHeight: 0.86, countertopThickness: 0.03,
      cutouts: [{ kind: 'oven', id: 'kitchen-oven', offset: [0, 0], size: [0.56, 0.59], opening_bottom_m: 0.15 }],
    });
    cabinet.updateMatrixWorld(true);
    expect(cabinet.children.some((child) => child.userData.part === 'carcass')).toBe(false);
    expect(cabinet.children.some((child) => child.userData.part === 'oven-cavity')).toBe(true);
    expect(cabinet.children.filter((child) => String(child.userData.part).startsWith('oven-frame-'))).toHaveLength(4);
    expect(cabinet.children.some((child) => child.userData.part === 'oven-door')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.part === 'countertop')).toBe(true);
    expect(cabinet.children.some((child) => String(child.userData.part).startsWith('countertop-'))).toBe(false);
    const size = new THREE.Box3().setFromObject(cabinet).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(0.64, 6);
    expect(size.y).toBeCloseTo(0.89, 6);
    expect(size.z).toBeCloseTo(0.64, 6);
  });

  it('orients the front by wall_side and rotation: north wall (south/0) faces +z, east wall (west/90) keeps -z', () => {
    const spec = { length: 0.60, depth: 0.60, cabinetHeight: 0.86, countertopThickness: 0.03, cutouts: [{ kind: 'oven' as const, id: 'kitchen-oven', offset: [0, 0] as [number, number], size: [0.56, 0.59] as [number, number], opening_bottom_m: 0.15 }] };
    const north = buildKitchenCabinetRun({ ...spec, wallSide: 'south', rotation: 0 });
    north.updateMatrixWorld(true);
    const northDoor = north.children.find((child) => child.userData.part === 'oven-door')!;
    const northFrame = north.children.find((child) => child.userData.part === 'oven-frame-top')!;
    expect(new THREE.Box3().setFromObject(northDoor).min.z).toBeGreaterThan(0.29);
    expect(new THREE.Box3().setFromObject(northFrame).min.z).toBeGreaterThan(0.29);
    const northCavity = north.children.find((child) => child.userData.part === 'oven-cavity')!;
    expect(new THREE.Box3().setFromObject(northCavity).max.z).toBeLessThan(0);

    const east = buildKitchenCabinetRun({ ...spec, wallSide: 'west', rotation: 90 });
    east.updateMatrixWorld(true);
    const eastDoor = east.children.find((child) => child.userData.part === 'oven-door')!;
    expect(new THREE.Box3().setFromObject(eastDoor).max.z).toBeLessThan(-0.29);
    const eastCavity = east.children.find((child) => child.userData.part === 'oven-cavity')!;
    expect(new THREE.Box3().setFromObject(eastCavity).min.z).toBeGreaterThan(0);
  });

  it('opens the robot bay through the carcass and keeps the closed door clear of the dock', () => {
    const cabinet = buildKitchenCabinetRun({
      length: 1.28, depth: 0.6, cabinetHeight: 0.86, countertopThickness: 0.03,
      cutouts: [{
        kind: 'robot_dock', id: 'kitchen-robot-dock-notch', offset: [0.3595, 0.0835], size: [0.45, 0.45],
        opening_height_m: 0.75, opening_bottom_m: 0.08,
        door: { type: 'hinged', width_m: 0.45, hinge: 'end_panel', hinge_side: 'east', bottom_opening_m: [0.4, 0.12], top_m: 0.84, vented: true },
      }],
    });
    cabinet.updateMatrixWorld(true);
    expect(cabinet.children.some((child) => child.userData.part === 'carcass')).toBe(false);
    expect(cabinet.children.some((child) => child.userData.part === 'robot-notch-carcass-west')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.part === 'robot-notch-carcass-east')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.part === 'end-panel-left')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.part === 'end-panel-right')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.part === 'robot-notch-activity-shelf')).toBe(true);
    expect(cabinet.children.filter((child) => child.userData.part?.startsWith('robot-notch-door-vent-'))).toHaveLength(3);
    const doorPanels = cabinet.children.filter((child) => child.userData.part?.startsWith('robot-notch-door-') && child.userData.part !== 'robot-notch-door-hinge-stile');
    expect(doorPanels).toHaveLength(5);
    for (const panel of doorPanels) {
      const box = new THREE.Box3().setFromObject(panel);
      expect(box.min.y).toBeGreaterThanOrEqual(0.12 - 1e-6);
      expect(box.max.y).toBeLessThanOrEqual(0.84 + 1e-6);
      expect(box.min.z).toBeGreaterThan(0.333 + 1e-9);
    }

    const openingMinX = 0.3595 - 0.45 / 2;
    const openingMaxX = 0.3595 + 0.45 / 2;
    const plinths = cabinet.children.filter((child) => child.userData.materialRole === 'plinth');
    expect(plinths).toHaveLength(2);
    const plinthBoxes = plinths.map((plinth) => new THREE.Box3().setFromObject(plinth)).sort((a, b) => a.min.x - b.min.x);
    expect(plinthBoxes[0].min.x).toBeCloseTo(-0.60, 6);
    expect(plinthBoxes[0].max.x).toBeCloseTo(openingMinX, 6);
    expect(plinthBoxes[1].min.x).toBeCloseTo(openingMaxX, 6);
    expect(plinthBoxes[1].max.x).toBeCloseTo(0.60, 6);

    const dock = buildFixture('robot_dock_gbath')!;
    dock.position.set(0.3595, 0, 0.0835);
    const world = new THREE.Group();
    world.add(cabinet, dock);
    world.updateMatrixWorld(true);
    const dockBase = dock.children.find((child) => child.userData.part === 'dock-base');
    expect(dockBase).toBeDefined();
    const dockBaseBox = new THREE.Box3().setFromObject(dockBase!);
    for (const plinth of plinths) {
      expect(new THREE.Box3().setFromObject(plinth).intersectsBox(dockBaseBox)).toBe(false);
    }
  });

  it('keeps water_supply as a hidden neutral inspection wireframe', () => {
    const fixture = buildFixture('water_supply')!;
    expect(fixture.children).toHaveLength(1);
    const wire = fixture.children[0] as THREE.Mesh;
    expect(wire.userData).toMatchObject({
      part: 'water-entry-valve-anchor',
      inspectionLayer: 'water-entry',
      inspectionVisibleOnly: true,
    });
    expect(wire.visible).toBe(false);
    expect((wire.material as THREE.MeshStandardMaterial).wireframe).toBe(true);
  });

  it('builds the corrected water heater at bottom 1.07m and top 1.61m', () => {
    const heater = buildFixture('water_heater')!;
    heater.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(heater);
    expect(box.min.x).toBeCloseTo(-0.17, 6);
    expect(box.min.y).toBeCloseTo(1.07, 6);
    expect(box.min.z).toBeCloseTo(-0.0875, 6);
    expect(box.max.x).toBeCloseTo(0.17, 6);
    expect(box.max.y).toBeCloseTo(1.61, 6);
    expect(box.max.z).toBeCloseTo(0.0875, 6);
  });

  it('builds the 600×350×2495mm pocket-door appliance cabinet with sliding storage doors and a vented appliance bay', () => {
    expect(getRecipeTypes()).toContain('pocket_door_appliance_cabinet');
    const cabinet = buildFixture('pocket_door_appliance_cabinet')!;
    cabinet.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(cabinet).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(0.60, 6);
    expect(size.y).toBeCloseTo(2.495, 6);
    expect(size.z).toBeCloseTo(0.35, 6);
    expect(cabinet.children.some((child) => child.userData.part === 'top-filler')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.part === 'lower-sliding-door')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.part === 'upper-sliding-door')).toBe(true);
    expect(cabinet.children.filter((child) => String(child.userData.part).startsWith('appliance-bay-vent-'))).toHaveLength(5);
    expect(cabinet.children.some((child) => child.userData.part === 'appliance-power-reserve' && child.userData.inspectionVisibleOnly === true)).toBe(true);
    expect(cabinet.children.some((child) => String(child.userData.part).toLowerCase().includes('tv'))).toBe(false);
  });
});

describe('wardrobe fixtures', () => {
  it('buildWardrobe180: 柜体 + 顶封板封到目标总高（默认 2.50 抵边吊底，可覆盖到原顶 2.80）', async () => {
    const { buildWardrobe180 } = await import('./FixtureFactory.js');
    const sizeOf = (g: THREE.Object3D) => {
      g.updateMatrixWorld(true);
      return new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3());
    };
    const low = sizeOf(buildWardrobe180());
    expect(low.x).toBeCloseTo(1.8, 5);
    expect(low.y).toBeCloseTo(2.5, 5);
    expect(low.z).toBeCloseTo(0.6, 5);
    const tall = sizeOf(buildWardrobe180(2.8));
    expect(tall.y).toBeCloseTo(2.8, 5);
  });

  it('keeps wardrobe_180 bounds while exposing cabinet parts', () => {
    const wardrobe = buildWardrobe180();
    wardrobe.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(wardrobe).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(1.8, 5);
    expect(size.y).toBeCloseTo(2.5, 5);
    expect(size.z).toBeCloseTo(0.6, 5);
    // 2026-12-18 #355 全屋衣柜统一平开门：buildWardrobe180 门扇 3→4（1.8m 柜每扇 0.45m 四等分）。
    expect(wardrobe.children.filter((child) => child.userData.materialRole === 'door_front')).toHaveLength(4);
    expect(wardrobe.children.some((child) => child.userData.part === 'interior-shelf')).toBe(true);
    expect(wardrobe.children.every((child) => child.name.length > 0 && child.userData.part && child.userData.materialRole)).toBe(true);
  });

  it('builds the master bedroom tall wardrobe with north-facing door details', () => {
    const wardrobe = buildFixture('master_wardrobe_tall_240');
    expect(wardrobe).not.toBeNull();
    wardrobe!.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(wardrobe!).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(2.4, 5);
    expect(size.y).toBeCloseTo(2.7, 5);
    expect(size.z).toBeCloseTo(0.628, 5);
    expect(wardrobe!.children.some((child) => child.userData.part === 'door-panel')).toBe(true);
    expect(wardrobe!.children.some((child) => child.userData.part === 'hanging-rod')).toBe(true);
  });

  it('splits bathroom cabinet doors into readable panels', () => {
    const cabinet = buildBathSideCabinetRun({ length: 1.2, depth: 0.5 });
    cabinet.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(cabinet).getSize(new THREE.Vector3());

    expect(size.x).toBeCloseTo(1.2, 2);
    expect(size.y).toBeCloseTo(2.0, 2);
    expect(size.z).toBeCloseTo(0.528, 2);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'door_front')).toHaveLength(2);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'door_seam')).toHaveLength(1);
    expect(cabinet.children.filter((child) => child.userData.materialRole === 'hardware')).toHaveLength(2);
    expect(cabinet.children.some((child) => child.userData.materialRole === 'plinth')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.materialRole === 'end_panel')).toBe(true);
    expect(cabinet.children.some((child) => child.userData.materialRole === 'shelf')).toBe(true);
  });
});

describe('bathroom fixtures', () => {
  it('moves the guest-bath mirror from the vanity into the mirror cabinet (DEC-2026-09-09-R2)', () => {
    // 客卫台盆柜自 issue #98 PR-3 起由参数化 buildVanity 生成（house.yaml vanity_layout 驱动，
    // 不再有写死配方；本测试用手写布局验证零件构成，声明与几何的对应由
    // tests/server/gbath-vanity-layout.test.ts 对实读配置断言）。
    const vanity = buildVanity({
      width: 0.69, depth: 0.5, height: 0.75,
      robot_bay_width: 0.5, robot_bay_clear_width: 0.46, panel_thickness: 0.02,
      drawer_width: 0.19,
    });
    // 2026-12-16 离墙整改：13 件 + 影缝盖板/挡水翻边/壁挂龙头三件 = 18 件。
    expect(vanity.children.length).toBe(18);
    expect(vanity.children.some((child) => child.userData.part === 'mirror')).toBe(false);
    expect(vanity.children.some((child) => child.userData.part === 'faucet-spout-arm')).toBe(true);
    expect(vanity.children.some((child) => child.userData.part === 'countertop-rear-gap-flashing')).toBe(true);

    const cabinet = buildFixture('mirror_cabinet_gbath')!;
    const door = cabinet.children.find((child) => child.userData.part === 'mirror-door');
    expect(door).toBeDefined();
    expect(door!.userData.materialRole).toBe('mirror');
    expect(door!.position.z).toBeCloseTo(0.076, 5);
    expect(door!.position.y).toBeCloseTo(1.55, 5);
  });

  it('builds towel_set with stable local parts, roles, and declared bounds', () => {
    const towelSet = buildFixture('towel_set');
    expect(towelSet).not.toBeNull();
    towelSet!.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(towelSet!);
    const size = box.getSize(new THREE.Vector3());
    // 2026-12-07 包络纠偏：杆长0.45沿局部x，含毛巾凸出0.06沿局部z，且以原点居中。
    expect(size.x).toBeCloseTo(0.45, 5);
    expect(size.y).toBeCloseTo(0.45, 5);
    expect(size.z).toBeCloseTo(0.06, 5);
    expect(box.min.x).toBeCloseTo(-0.225, 5);
    expect(box.max.x).toBeCloseTo(0.225, 5);
    expect(box.min.z).toBeCloseTo(-0.03, 5);
    expect(box.max.z).toBeCloseTo(0.03, 5);
    expect(towelSet!.children.map((child) => ({ part: child.userData.part, materialRole: child.userData.materialRole }))).toEqual([
      { part: 'towel-bar', materialRole: 'hardware' },
      { part: 'towel', materialRole: 'fabric' },
    ]);
    expect(towelSet!.children.every((child) => child.position.x === 0)).toBe(true);
  });

  it('builds the guest-bath heated towel rack as a ladder hugging its wall (DEC-2026-10-17-R14)', () => {
    const rack = buildFixture('heated_towel_rack');
    expect(rack).not.toBeNull();
    // 2 rails + 4 rungs + 1 towel.
    expect(rack!.children.length).toBeGreaterThanOrEqual(7);
    expect(rack!.children.some((child) => child.userData.materialRole === 'hardware')).toBe(true);
    expect(rack!.children.some((child) => child.userData.materialRole === 'fabric')).toBe(true);
    expect(['rail-1', 'rail-2', 'rung-1', 'rung-2', 'rung-3', 'rung-4', 'towel'].every(
      (part) => rack!.children.some((child) => child.userData.part === part),
    )).toBe(true);
    rack!.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rack!);
    const size = box.getSize(new THREE.Vector3());
    expect(Math.abs(box.max.y - 1.80)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(size.z - 0.10)).toBeLessThanOrEqual(0.02);
    // 挂墙长轴沿 local x（rotation=90 后贴南北向的 w_gbath_west_open_vanity），凸出进深沿 local z 朝 +x。
    expect(size.x).toBeCloseTo(0.55, 2);
    expect(size.x).toBeGreaterThan(size.z);
  });
});

describe('plumbing fixtures', () => {
  it('builds a low round drain with a rim and multiple grate details', () => {
    const drain = buildFixture('drain');
    expect(drain).not.toBeNull();
    drain!.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(drain!).getSize(new THREE.Vector3());
    const cylinders = drain!.children.filter((part) => part instanceof THREE.Mesh && part.geometry.type === 'CylinderGeometry');

    expect(size.y).toBeLessThanOrEqual(0.03);
    expect(size.x).toBeGreaterThan(0.1);
    expect(size.z).toBeGreaterThan(0.1);
    expect(drain!.children.length).toBeGreaterThanOrEqual(5);
    expect(cylinders.length).toBeGreaterThanOrEqual(2);
  });

  it('builds the invisible tile drain flush with a recessed dark groove and a tiled cover', () => {
    const drain = buildFixture('invisible_tile_drain');
    expect(drain).not.toBeNull();
    drain!.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(drain!);
    expect(box.max.y).toBeCloseTo(0, 6);
    expect(box.min.y).toBeLessThan(-0.012);
    expect(box.max.x - box.min.x).toBeCloseTo(0.100, 6);
    expect(box.max.z - box.min.z).toBeCloseTo(0.100, 6);
    const parts = drain!.children.filter((part) => part instanceof THREE.Mesh);
    const cover = parts.find((part) => part.userData?.materialRole === 'invisible_drain_tile');
    expect(cover).toBeDefined();
    expect((cover as THREE.Mesh).userData.noBatch).toBe(true);
    expect((cover as THREE.Mesh).userData.noMerge).toBe(true);
    const coverBox = new THREE.Box3().setFromObject(cover!);
    expect(coverBox.max.x - coverBox.min.x).toBeCloseTo(0.089, 6);
    expect(parts.every((part) => (part.material as THREE.MeshStandardMaterial).metalness! <= 0.25)).toBe(true);
  });

  it('builds the faucet as a compact wall escutcheon with a horizontal spout', () => {
    const faucet = buildFixture('faucet');
    expect(faucet).not.toBeNull();
    faucet!.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(faucet!).getSize(new THREE.Vector3());

    expect(size.y).toBeLessThanOrEqual(0.22);
    expect(size.z).toBeGreaterThan(size.y);
    expect(faucet!.children.length).toBeGreaterThanOrEqual(3);
    expect(faucet!.children.filter((part) => part instanceof THREE.Mesh && part.geometry.type === 'CylinderGeometry')).toHaveLength(3);
  });
});

describe('living room TV proposal fixtures', () => {
  it('keeps the TV independent from the low cabinet instead of rendering a TV backboard', () => {
    const tv = fixtureSize('tv_65');
    const lowCabinet = fixtureSize('tv_wall_low');

    expect(tv.x).toBeCloseTo(1.45, 2);
    expect(tv.y).toBeCloseTo(0.84, 2);
    expect(lowCabinet.y).toBeLessThan(0.51);
  });

  it('builds the taller display cabinet with drawers and open shelving', () => {
    const display = buildFixture('tv_display_cabinet');
    expect(display).not.toBeNull();
    display!.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(display!).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(1.35, 2);
    expect(size.z).toBeCloseTo(0.35, 2);
    expect(size.y).toBeCloseTo(1.10, 2);
    expect(display!.children.some((part) => part.userData.part === 'drawer-front-upper')).toBe(true);
    // 2026-12-11 roam3 评审 P0-3：上开架早在 2026-12-10 改为平门，旧 'display-shelf-upper' 断言自此过期；
    // 本轮中段重开一格开放层板，断言改为新件 'open-niche-shelf'（开放格层板）。
    expect(display!.children.some((part) => part.userData.part === 'open-niche-shelf')).toBe(true);
  });

  it('uses five visible legs so the low cabinet is a freestanding piece', () => {
    const lowCabinet = buildFixture('tv_wall_low');
    const legs = lowCabinet!.children.filter((part) => part instanceof THREE.Mesh && part.geometry.type === 'CylinderGeometry');

    expect(legs).toHaveLength(5);
  });

  it('keeps the tall cabinet below the ceiling with an open storage niche', () => {
    const cabinet = fixtureSize('wall_cabinet_tall');

    expect(cabinet.x).toBeCloseTo(1.35, 2);
    expect(cabinet.y).toBeCloseTo(2.715, 2);
    expect(cabinet.z).toBeCloseTo(0.375, 2);
  });

  it('renders the TV-side fiddle-leaf fig as a compact, freestanding accent', () => {
    const plant = fixtureSize('plant_fiddle');

    // 2026-12-11 客厅软装：琴叶榕改紧凑矮株（株高约 1.55m、叶幅加宽），Box3 实算
    // size ≈ [0.760, 1.591, 0.700]；旧 1.77/0.40 是改款前基准，随配方作废（不许把家具改回旧尺寸）。
    expect(plant.x).toBeLessThan(0.9);
    expect(plant.y).toBeCloseTo(1.59, 2);
    expect(plant.z).toBeCloseTo(0.7, 2);
  });
});

describe('condensate coordination fixtures', () => {
  // 2026-11-07 issue #98 PR-10：三件的零件位置改由锚点派生的链几何算出（FixtureFactory
  // 不再持有链段长度常量）。这里用真实锚点值解出链，再断言派生几何下各段仍首尾相接、
  // 坐标仍落在原设计值上——「派生」不等于「漂移」。
  const chainAnchors = {
    hvacAnchors: new Map([['indoor_master', { x: 3.70, z: 5.10 }]]),
    hvacTerminals: [{ id: 'condensate_master_candidate', position: { x: 2.0, y: 0.1, z: 2.5 } }],
    mepRoute: { penetration: [{ wall: 'w_mbath_south', at: { x: 2.30, z: 2.86 } }] },
    wardrobe: { type: 'master_north_wall_wardrobe_950', id: 'mb.wardrobe_950', x: 2.45, z: 4.59, rotation: 0, support: { kind: 'floor' as const } },
    // along 2.60 = 沿墙距离（自起点顶点 v_bath_ne z=1.10 起算）→ 世界锚点 z=3.70，
    // 即管行 z[3.10,4.30] 中点（issue #98 PR-9 删除「along = 绝对 z」特例后的口径）。
    wallRun: { type: 'mb_vanity_pvc_box', id: 'mb.vanity_pvc_box', wall: 'w_mbath_east', wall_side: 'west' as const, along: 2.60, rotation: 270, support: { kind: 'floor' as const } },
    // 墙段夹具带 thickness/line_datum（2026-11-29 阶段 1）：链解算按宿主墙声明解完成面
    // 距离（shared/wall-faces.ts）；0.12 + centerline 与旧全局 WALL_THICKNESS 同值。
    wallSegments: new Map([
      ['w_mb_east', [{ x1: 4.20, z1: 5.55, x2: 4.20, z2: 9.80, thickness: 0.12, line_datum: 'centerline' as const }]],
      ['w_mbath_east', [{ x1: 2.60, z1: 1.10, x2: 2.60, z2: 4.30, thickness: 0.12, line_datum: 'centerline' as const }]],
      ['w_mbath_south', [{ x1: 0.40, z1: 2.86, x2: 2.60, z2: 2.86, thickness: 0.12, line_datum: 'centerline' as const }]],
    ]),
  };
  const chain = buildCondensateChain(chainAnchors);
  const geometry = chain.geometry!;

  it('resolves the chain geometry from anchors at the declared design values', () => {
    expect(chain.diagnostics).toEqual([]);
    expect(geometry.placements.condensate_pipe_ac_outlet.x).toBeCloseTo(3.70, 9);
    expect(geometry.placements.condensate_pipe_ac_outlet.z).toBeCloseTo(5.10, 9);
    expect(geometry.placements.mb_vanity_pvc_wardrobe_entry.x).toBeCloseTo(2.925, 9);
    expect(geometry.placements.mb_vanity_pvc_wardrobe_entry.z).toBeCloseTo(4.62, 9);
    expect(geometry.placements.mb_vanity_pvc_service_chase.x).toBeCloseTo(2.925, 9);
    expect(geometry.placements.mb_vanity_pvc_service_chase.z).toBeCloseTo(4.62, 9);
    expect(geometry.derived.boxTurnX).toBeCloseTo(4.10, 6);
    expect(geometry.derived.wallRunX).toBeCloseTo(2.50, 6);
    expect(geometry.points.fold).toEqual({ x: 2.30, z: 3.10 });
    expect(geometry.points.candidate).toEqual({ x: 2.00, z: 2.50 });
  });

  it('connects the ac_master outlet through the wardrobe to the wall-side master-bath candidate route', () => {
    const wallRun = buildFixture('mb_vanity_pvc_box')!;
    const world = new THREE.Group();
    const outletRoot = new THREE.Group();
    outletRoot.position.set(geometry.placements.condensate_pipe_ac_outlet.x, 0, geometry.placements.condensate_pipe_ac_outlet.z);
    outletRoot.add(buildCondensateAcOutlet(geometry));
    const wallRoot = new THREE.Group();
    wallRoot.position.set(2.50, 0, 3.70);
    wallRoot.rotation.y = THREE.MathUtils.degToRad(270);
    wallRoot.add(wallRun);
    const entryRoot = new THREE.Group();
    entryRoot.position.set(geometry.placements.mb_vanity_pvc_wardrobe_entry.x, 0, geometry.placements.mb_vanity_pvc_wardrobe_entry.z);
    entryRoot.add(buildCondensateWardrobeEntry(geometry));
    const chaseRoot = new THREE.Group();
    chaseRoot.position.set(geometry.placements.mb_vanity_pvc_service_chase.x, 0, geometry.placements.mb_vanity_pvc_service_chase.z);
    chaseRoot.add(buildCondensateServiceChase(geometry));
    world.add(outletRoot, wallRoot, entryRoot, chaseRoot);
    world.updateMatrixWorld(true);
    const parts = new Map<string, THREE.Object3D>();
    world.traverse((object) => { if (object.userData.part) parts.set(object.userData.part, object); });
    const endpoints = (part: string) => {
      const mesh = parts.get(part) as THREE.Mesh;
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox!;
      return [new THREE.Vector3(0, box.min.y, 0).applyMatrix4(mesh.matrixWorld), new THREE.Vector3(0, box.max.y, 0).applyMatrix4(mesh.matrixWorld)];
    };
    const endpointGap = (a: string, b: string) => Math.min(...endpoints(a).flatMap((from) => endpoints(b).map((to) => from.distanceTo(to))));
    const wallBox = new THREE.Box3().setFromObject(parts.get('condensate-pipe-wall-run')!);
    const wallTrim = new THREE.Box3().setFromObject(parts.get('condensate-wall-trim')!);
    const entryWall = new THREE.Box3().setFromObject(parts.get('condensate-pipe-wall-to-wardrobe-top')!);
    const wardrobeTopToWall = new THREE.Box3().setFromObject(parts.get('condensate-pipe-wardrobe-top-to-wall')!);
    const northRun = new THREE.Box3().setFromObject(parts.get('condensate-pipe-penetration-to-bath-ceiling')!);
    const penetrationBend = new THREE.Box3().setFromObject(parts.get('condensate-pipe-wall-to-penetration')!);
    const candidateDrop = new THREE.Box3().setFromObject(parts.get('condensate-pipe-at-master-bath-candidate')!);
    expect(parts.has('condensate-pipe-ac-outlet-rise-to-wall-run')).toBe(false);
    const ordered = [
      'condensate-pipe-ac-outlet-to-wall',
      'condensate-pipe-ac-box-to-wardrobe-top',
      'condensate-pipe-wall-to-wardrobe-top',
      'condensate-pipe-wardrobe-top-to-wall',
      'condensate-pipe-wardrobe-drop-to-wall',
      'condensate-pipe-wall-run',
      'condensate-pipe-wall-to-penetration',
      'condensate-pipe-penetration-to-bath-ceiling',
      'condensate-pipe-bath-ceiling-to-candidate',
      'condensate-pipe-at-master-bath-candidate',
    ];
    for (let index = 0; index < ordered.length - 1; index += 1) {
      expect(endpointGap(ordered[index], ordered[index + 1])).toBeLessThanOrEqual(0.03);
    }
    expect(wallBox.min.x).toBeGreaterThan(2.48);
    expect(wallBox.max.x).toBeLessThan(2.52);
    expect(wallTrim.max.x).toBeCloseTo(2.54, 3);
    expect(wallTrim.min.x).toBeCloseTo(2.46, 3);
    expect(new THREE.Box3().setFromObject(entryRoot).max.y).toBeLessThanOrEqual(2.8);
    expect(wardrobeTopToWall.min.x).toBeCloseTo(2.50, 3);
    expect(entryWall.min.x).toBeCloseTo(2.925, 3);
    expect(wallBox.min.z).toBeCloseTo(3.10, 3);
    expect(wallBox.max.z).toBeCloseTo(4.30, 3);
    expect(penetrationBend.min.x).toBeCloseTo(2.30, 3);
    expect(penetrationBend.max.x).toBeCloseTo(2.50, 3);
    expect(northRun.min.z).toBeCloseTo(2.5, 3);
    expect(northRun.max.z).toBeCloseTo(3.10, 3);
    expect(candidateDrop.min.y).toBeCloseTo(0.1, 3);
    expect(candidateDrop.max.y).toBeCloseTo(2.65, 3);
    expect([...parts.values()].filter((part) => String(part.userData.part).startsWith('condensate-pipe-')).every((part) => part.visible === false)).toBe(true);
  });

  it('follows the anchors when the wardrobe or the penetration moves', () => {
    const movedWardrobe = buildCondensateChain({
      ...chainAnchors,
      wardrobe: { type: 'master_north_wall_wardrobe_950', id: 'mb.wardrobe_950', x: 2.55, z: 4.59, rotation: 0, support: { kind: 'floor' as const } },
    });
    expect(movedWardrobe.diagnostics).toEqual([]);
    // 衣柜东移 0.10m：服务带锚点与两段（entry/chase）一起东移，接口仍重合。
    expect(movedWardrobe.geometry!.placements.mb_vanity_pvc_wardrobe_entry.x).toBeCloseTo(3.025, 9);
    expect(movedWardrobe.geometry!.placements.mb_vanity_pvc_service_chase.x).toBeCloseTo(3.025, 9);
    expect(movedWardrobe.geometry!.plan).toHaveLength(geometry.plan.length);

    const movedPenetration = buildCondensateChain({
      ...chainAnchors,
      mepRoute: { penetration: [{ wall: 'w_mbath_south', at: { x: 2.40, z: 2.86 } }] },
    });
    expect(movedPenetration.diagnostics).toEqual([]);
    // 穿墙点西移 0.10m：折点与折后各段跟着走，服务带锚点不动。
    expect(movedPenetration.geometry!.points.fold.x).toBeCloseTo(2.40, 9);
    expect(movedPenetration.geometry!.points.fold.z).toBeCloseTo(3.10, 9);
    expect(movedPenetration.geometry!.placements.mb_vanity_pvc_service_chase.x).toBeCloseTo(2.925, 9);
  });

  it('alarms through the diagnostics when a segment interface stops coinciding', () => {
    const broken = buildCondensateChain({
      ...chainAnchors,
      // 衣柜北移 0.10m（南缘 4.30→4.40）：柜顶下落段止于新南缘，墙行包管 along 没跟着改
      // → 接口不重合，整条链作废并显形，而不是画一条对不上包管的管。
      wardrobe: { type: 'master_north_wall_wardrobe_950', id: 'mb.wardrobe_950', x: 2.45, z: 4.69, rotation: 0, support: { kind: 'floor' as const } },
    });
    expect(broken.geometry).toBeNull();
    expect(broken.diagnostics.some((line) => line.includes('接口不重合'))).toBe(true);
  });
});

describe('electrical panel fixtures', () => {
  it('builds readable strong and weak panel boxes with door details', () => {
    const strong = buildFixture('strong_panel');
    const weak = buildFixture('weak_panel');

    expect(strong).not.toBeNull();
    expect(weak).not.toBeNull();
    expect(strong!.children.length).toBeGreaterThan(5);
    expect(weak!.children.length).toBeGreaterThan(5);
    expect(fixtureSize('strong_panel').y).toBeCloseTo(1, 2);
    expect(fixtureSize('weak_panel').y).toBeCloseTo(0.75, 2);
  });
});
