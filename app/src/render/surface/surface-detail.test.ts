import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

interface FakeImageData { data: Uint8ClampedArray; width: number; height: number; colorSpace: string }

function makeCanvas() {
  let image: FakeImageData | null = null;
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 0,
    fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), strokeRect: vi.fn(),
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(),
    createImageData: (width: number, height: number): FakeImageData => ({
      data: new Uint8ClampedArray(width * height * 4), width, height, colorSpace: 'srgb',
    }),
    getImageData: (_x: number, _y: number, width: number, height: number): FakeImageData =>
      image ?? { data: new Uint8ClampedArray(width * height * 4), width, height, colorSpace: 'srgb' },
    putImageData: (next: FakeImageData) => { image = next; },
  };
  return { width: 0, height: 0, getContext: () => ctx };
}

(globalThis as any).document = { createElement: vi.fn(() => makeCanvas()) };

import { SurfaceTextureLibrary } from './surface-textures.js';
import { SurfaceDetailDecorator } from './SurfaceDetailDecorator.js';
import { furnitureSurfaceRule } from './furniture-surfaces.js';
import { calibrateBoxUvToMeters } from './metric-uv.js';
import { TextureManager } from '../TextureManager.js';

describe('程序化表面细节', () => {
  beforeEach(() => vi.clearAllMocks());

  it('六种工艺共享生成、确定性且调制灰度限制在 ±5% 内', () => {
    const a = new SurfaceTextureLibrary();
    const b = new SurfaceTextureLibrary();
    for (const process of ['wall', 'fabric', 'wood', 'lacquer', 'metal', 'stone'] as const) {
      const first = a.get(process);
      expect(a.get(process)).toBe(first);
      const second = b.get(process);
      const canvas = first.normalMap.image as HTMLCanvasElement;
      expect(canvas.width).toBe(process === 'wall' || process === 'wood' || process === 'stone' ? 512 : 256);
      expect(first.normalMap.wrapS).toBe(THREE.RepeatWrapping);
      const expectedRepeat = process === 'wood' || process === 'stone' ? 1 : process === 'metal' ? 4 : 2;
      expect(first.normalMap.repeat.x).toBeCloseTo(expectedRepeat);
      const normal = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      const otherCanvas = second.normalMap.image as HTMLCanvasElement;
      const other = otherCanvas.getContext('2d')!.getImageData(0, 0, otherCanvas.width, otherCanvas.height).data;
      expect(Array.from(normal.slice(0, 256))).toEqual(Array.from(other.slice(0, 256)));
      if (first.modulationMap) {
        const modCanvas = first.modulationMap.image as HTMLCanvasElement;
        const mod = modCanvas.getContext('2d')!.getImageData(0, 0, modCanvas.width, modCanvas.height).data;
        for (let i = 0; i < mod.length; i += 4 * 97) {
          expect(mod[i]).toBe(mod[i + 1]);
          expect(mod[i]).toBe(mod[i + 2]);
          expect(mod[i]).toBeGreaterThanOrEqual(244);
          expect(mod[i]).toBeLessThanOrEqual(266);
        }
      }
    }
    expect(a.textureCount).toBe(17);
    expect(a.estimatedMemoryMiB).toBeCloseTo(13.67, 1);
  });

  it('声明表只认家具类型和 materialRole，未知组合不装饰', () => {
    expect(furnitureSurfaceRule('sofa_3seat', 'upholstery')?.process).toBe('fabric');
    expect(furnitureSurfaceRule('kitchen_cabinet_run', 'door_front')?.process).toBe('lacquer');
    expect(furnitureSurfaceRule('dining_table_round', 'countertop')?.process).toBe('wood');
    expect(furnitureSurfaceRule('dining_table_round', 'door_front')).toBeNull();
    expect(furnitureSurfaceRule('fridge', 'body')).toBeNull();
    expect(furnitureSurfaceRule(undefined, 'upholstery')).toBeNull();
  });

  it('家具按角色装饰且不改基色；圆角软包使用米制投影', () => {
    const decorator = new SurfaceDetailDecorator();
    const root = new THREE.Group();
    const furniture = new THREE.Group();
    furniture.userData.furnishingType = 'sofa_3seat';
    const material = new THREE.MeshStandardMaterial({ color: '#6B8E9B', roughness: 0.9 });
    const mesh = new THREE.Mesh(new RoundedBoxGeometry(1, 0.4, 0.8, 2, 0.05), material);
    mesh.userData.materialRole = 'upholstery';
    furniture.add(mesh);
    root.add(furniture);
    decorator.decorateScene(root);
    expect(material.color.getHexString()).toBe('6b8e9b');
    expect(material.userData.surfaceDetailProcess).toBe('fabric');
    expect(material.normalMap).toBeDefined();
    expect(mesh.geometry.userData.surfaceMetricUv).toBe(true);
    expect(decorator.snapshot.furnitureParts).toBe(1);
    decorator.dispose();
  });

  it('墙/门头/墙裙装饰，但检视层、幕墙玻璃、合批门和电气全部排除', () => {
    const decorator = new SurfaceDetailDecorator();
    const root = new THREE.Group();
    const wallGeometry = new THREE.BoxGeometry(2, 2.8, 0.12);
    calibrateBoxUvToMeters(wallGeometry);
    const wall = new THREE.Mesh(wallGeometry, new THREE.MeshStandardMaterial({ color: '#f5f2ea' }));
    wall.userData.type = 'wall';
    root.add(wall);
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(1, 0.3, 0.12), new THREE.MeshStandardMaterial());
    lintel.userData.type = 'lintel';
    root.add(lintel);
    const excluded: THREE.Mesh[] = [];
    for (const [type, extra] of [
      ['wall_region', { inspectionLayer: 'wall-tile' }],
      ['wall', { inspectionLayer: 'wall-paint' }],
      ['curtain_run', {}],
      ['door', {}],
      ['wall_fill', {}],
      ['wall_corner_fill', {}],
    ] as const) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.1), new THREE.MeshStandardMaterial());
      mesh.userData = { type, ...extra };
      root.add(mesh);
      excluded.push(mesh);
    }
    const electrical = new THREE.Group();
    electrical.name = 'electrical:outlet';
    const outlet = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.05), new THREE.MeshStandardMaterial());
    outlet.userData.materialRole = 'hardware';
    electrical.add(outlet);
    root.add(electrical);
    decorator.decorateScene(root);
    expect((wall.material as THREE.MeshStandardMaterial).userData.surfaceDetailProcess).toBe('wall');
    expect((lintel.material as THREE.MeshStandardMaterial).userData.surfaceDetailProcess).toBe('wall');
    for (const mesh of [...excluded, outlet]) expect((mesh.material as THREE.MeshStandardMaterial).normalMap).toBeFalsy();
    expect(decorator.snapshot.walls).toBe(2);
    decorator.dispose();
  });

  it('材质预演：纯色漆保留墙面细节，瓷砖 PBR 接管，换回漆面不残留瓷砖贴图', () => {
    const decorator = new SurfaceDetailDecorator();
    const manager = new TextureManager(undefined, (mesh) => decorator.refreshMesh(mesh));
    const geometry = new THREE.BoxGeometry(2, 2.8, 0.12);
    calibrateBoxUvToMeters(geometry);
    const wall = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: '#f5f2ea', roughness: 0.85 }));
    wall.userData = { type: 'wall', roomId: 'living_dining' };
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshStandardMaterial());
    floor.userData = { type: 'floor', roomId: 'living_dining' };
    manager.setMeshes([floor], [wall]);
    decorator.decorateScene(new THREE.Group().add(wall, floor));
    const wallMaterial = wall.material as THREE.MeshStandardMaterial;
    const paintNormal = wallMaterial.normalMap;

    manager.applyToRoom('living_dining', { type: 'ceramic_tile_v2', color: '#e8e4dc', tile_mm: 600 }, 'wall');
    expect(wallMaterial.userData.surfaceDetailProcess).toBe('preview-pbr');
    expect(wallMaterial.normalMap).not.toBe(paintNormal);
    const tileNormal = wallMaterial.normalMap;

    manager.applyToRoom('living_dining', { type: 'matte_paint', color: '#f7f5ef' }, 'wall');
    expect(wallMaterial.userData.surfaceDetailProcess).toBe('wall');
    expect(wallMaterial.normalMap).toBe(paintNormal);
    expect(wallMaterial.normalMap).not.toBe(tileNormal);

    manager.applyToRoom('living_dining', { type: 'wood_plank', color: '#c49a6c', plank_mm: [800, 800] }, 'floor');
    const floorMaterial = floor.material as THREE.MeshStandardMaterial;
    expect(floorMaterial.normalMap).toBeDefined();
    expect(floorMaterial.roughnessMap).toBeDefined();
    manager.applyToRoom('living_dining', { type: 'matte_paint', color: '#f7f5ef' }, 'floor');
    expect(floorMaterial.normalMap).toBeFalsy();
    expect(floorMaterial.roughnessMap).toBeFalsy();
    decorator.dispose();
  });
});
