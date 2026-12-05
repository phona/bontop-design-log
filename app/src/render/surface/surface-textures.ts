import * as THREE from 'three';
import { mulberry32 } from '../seeded-rng.js';

export type SurfaceProcess = 'wall' | 'fabric' | 'wood' | 'lacquer' | 'metal' | 'stone';

export interface SurfaceMaps {
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  modulationMap?: THREE.CanvasTexture;
}

interface SurfaceRecipe {
  size: number;
  worldSize: number;
  seed: number;
  normalStrength: number;
  roughMean: number;
  roughVariation: number;
  relief: number;
  modulation: boolean;
}

const RECIPES: Record<SurfaceProcess, SurfaceRecipe> = {
  // 512px / 0.5m = 1024px/m；颗粒约 8mm，1.5m 外不作 albedo  modulation。
  wall: { size: 512, worldSize: 0.5, seed: 1101, normalStrength: 1.4, roughMean: 0.86, roughVariation: 0.035, relief: 11, modulation: false },
  // 256px / 0.5m = 512px/m；经纬起伏区分于漆面颗粒。
  fabric: { size: 256, worldSize: 0.5, seed: 2202, normalStrength: 2.6, roughMean: 0.94, roughVariation: 0.035, relief: 22, modulation: true },
  // 512px / 1m = 512px/m；顺纹沿 U，不按零件颜色猜木种。
  wood: { size: 512, worldSize: 1, seed: 3303, normalStrength: 2.0, roughMean: 0.72, roughVariation: 0.055, relief: 18, modulation: true },
  lacquer: { size: 256, worldSize: 0.5, seed: 4404, normalStrength: 1.2, roughMean: 0.82, roughVariation: 0.045, relief: 10, modulation: true },
  metal: { size: 256, worldSize: 0.25, seed: 5505, normalStrength: 1.5, roughMean: 0.68, roughVariation: 0.05, relief: 12, modulation: true },
  stone: { size: 512, worldSize: 1, seed: 6606, normalStrength: 1.8, roughMean: 0.88, roughVariation: 0.04, relief: 16, modulation: true },
};

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function periodicNoise(x: number, y: number, cells: number, seed: number): number {
  const fx = (x / cells) * Math.PI * 2;
  const fy = (y / cells) * Math.PI * 2;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  const tx = fx - ix, ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
  const wrap = (n: number) => ((n % cells) + cells) % cells;
  const a = hash2(wrap(ix), wrap(iy), seed);
  const b = hash2(wrap(ix + 1), wrap(iy), seed);
  const c = hash2(wrap(ix), wrap(iy + 1), seed);
  const d = hash2(wrap(ix + 1), wrap(iy + 1), seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

function sampleHeight(process: SurfaceProcess, x: number, y: number, size: number, seed: number): number {
  const fine = periodicNoise(x, y, process === 'stone' ? 96 : 48, seed) - 0.5;
  const broad = periodicNoise(x, y, 6, seed + 17) - 0.5;
  if (process === 'fabric') {
    const warp = Math.sin((x / size) * Math.PI * 2 * 64);
    const weft = Math.sin((y / size) * Math.PI * 2 * 64);
    return fine * 0.42 + warp * weft * 0.58;
  }
  if (process === 'wood') {
    const grain = periodicNoise(x, y * 7, 8, seed + 31) - 0.5;
    const line = Math.sin((y / size) * Math.PI * 2 * 42 + broad * 8);
    return grain * 0.75 + line * 0.25;
  }
  if (process === 'metal') {
    const brush = periodicNoise(x, y * 12, 12, seed + 41) - 0.5;
    return brush * 0.8 + fine * 0.2;
  }
  if (process === 'lacquer') return fine * 0.65 + broad * 0.35;
  if (process === 'stone') {
    const fleck = hash2(Math.floor(x / 3), Math.floor(y / 3), seed + 53) > 0.965 ? 0.5 : 0;
    return fine * 0.7 + broad * 0.2 + fleck;
  }
  return fine * 0.8 + broad * 0.2;
}

function heightToNormal(height: Float32Array, size: number, strength: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const left = height[y * size + ((x - 1 + size) % size)];
      const right = height[y * size + ((x + 1) % size)];
      const down = height[((y - 1 + size) % size) * size + x];
      const up = height[((y + 1) % size) * size + x];
      const dx = (right - left) * strength;
      const dy = (up - down) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * size + x) * 4;
      out[i] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

function makeTexture(data: Uint8ClampedArray, size: number, colorSpace: THREE.ColorSpace): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(size, size);
  image.data.set(data);
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = colorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** 全屋只生成每种工艺一次；所有随机由种子和周期坐标决定，边缘可无缝 wrap。 */
export class SurfaceTextureLibrary {
  private cache = new Map<SurfaceProcess, SurfaceMaps>();

  get(process: SurfaceProcess): SurfaceMaps {
    const cached = this.cache.get(process);
    if (cached) return cached;
    const recipe = RECIPES[process];
    const size = recipe.size;
    const height = new Float32Array(size * size);
    const normal = new Uint8ClampedArray(size * size * 4);
    const rough = new Uint8ClampedArray(size * size * 4);
    const modulation = recipe.modulation ? new Uint8ClampedArray(size * size * 4) : undefined;
    const rng = mulberry32(recipe.seed);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        height[i] = sampleHeight(process, x, y, size, recipe.seed);
        const grain = (rng() - 0.5) * 0.18;
        const r = Math.round(Math.min(1, Math.max(0, recipe.roughMean + height[i] * recipe.roughVariation + grain * recipe.roughVariation)) * 255);
        const j = i * 4;
        rough[j] = rough[j + 1] = rough[j + 2] = r;
        rough[j + 3] = 255;
        if (modulation) {
          // 以 255 为中心、最大 ±11/255（4.3%），不改 material.color。
          const value = Math.round(255 + height[i] * 11);
          modulation[j] = modulation[j + 1] = modulation[j + 2] = value;
          modulation[j + 3] = 255;
        }
      }
    }
    normal.set(heightToNormal(height, size, recipe.normalStrength));
    const result: SurfaceMaps = {
      normalMap: makeTexture(normal, size, THREE.NoColorSpace),
      roughnessMap: makeTexture(rough, size, THREE.NoColorSpace),
      ...(modulation ? { modulationMap: makeTexture(modulation, size, THREE.SRGBColorSpace) } : {}),
    };
    for (const texture of [result.normalMap, result.roughnessMap, result.modulationMap]) {
      if (!texture) continue;
      texture.repeat.set(1 / recipe.worldSize, 1 / recipe.worldSize);
    }
    this.cache.set(process, result);
    return result;
  }

  get textureCount(): number {
    let count = 0;
    for (const maps of this.cache.values()) count += maps.modulationMap ? 3 : 2;
    return count;
  }

  /** RGBA + 完整 mipmap 链（×4/3）的保守显存估算，单位 MiB。 */
  get estimatedMemoryMiB(): number {
    let bytes = 0;
    for (const [process, maps] of this.cache) {
      const count = maps.modulationMap ? 3 : 2;
      bytes += count * RECIPES[process].size ** 2 * 4 * 4 / 3;
    }
    return bytes / (1024 * 1024);
  }

  dispose(): void {
    for (const maps of this.cache.values()) {
      for (const texture of [maps.normalMap, maps.roughnessMap, maps.modulationMap]) texture?.dispose();
    }
    this.cache.clear();
  }
}
