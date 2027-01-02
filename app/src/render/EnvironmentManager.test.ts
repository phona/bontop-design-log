import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('three', () => {
  class Vector3 {
    constructor(public x = 0, public y = 0, public z = 0) {}
    set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; }
  }
  class Color { constructor(public hex: number | string = 0) {} setHex(h: number) { this.hex = h; } clone() { return new Color(this.hex); } lerp() { return this; } }
  class Light {
    position = new Vector3();
    color = new Color();
    intensity: number;
    visible = true;
    castShadow = false;
    constructor(_color?: number | string, intensity = 1) { this.intensity = intensity; }
    shadow = { mapSize: { set: vi.fn() }, bias: 0, camera: { left: 0, right: 0, top: 0, bottom: 0, near: 0, far: 0, updateProjectionMatrix: vi.fn() } };
  }
  class DataTexture {
    static instances: DataTexture[] = [];
    needsUpdate = false;
    mapping = '';
    colorSpace = '';
    dispose = vi.fn();
    constructor(public data: Float32Array, public width: number, public height: number, public format: number, public type: number) {
      DataTexture.instances.push(this);
    }
  }
  class PMREMGenerator {
    static calls: DataTexture[] = [];
    static envTextures: Array<{ dispose: ReturnType<typeof vi.fn> }> = [];
    fromEquirectangular(texture: DataTexture) {
      PMREMGenerator.calls.push(texture);
      const envTexture = { dispose: vi.fn() };
      PMREMGenerator.envTextures.push(envTexture);
      return { texture: envTexture };
    }
    dispose = vi.fn();
  }
  return {
    Scene: class { environment: unknown = null; environmentIntensity = 1; background: unknown = null; add = vi.fn(); },
    AmbientLight: class extends Light {},
    HemisphereLight: class extends Light {
      groundColor = new Color();
      constructor(_skyColor: number | string, _groundColor: number | string, intensity = 1) { super(_skyColor, intensity); this.groundColor = new Color(_groundColor); }
    },
    DirectionalLight: class extends Light {},
    RectAreaLight: class extends Light {
      lookAt = vi.fn();
      constructor(color?: number | string, intensity = 1, public width = 1, public height = 1) { super(color, intensity); }
    },
    Group: class { children: unknown[] = []; name = ''; add = vi.fn(function (this: { children: unknown[] }, o: unknown) { this.children.push(o); }); traverse = vi.fn(); },
    DataTexture,
    PMREMGenerator,
    RGBAFormat: 1023,
    FloatType: 1015,
    LinearSRGBColorSpace: 'linear-srgb',
    EquirectangularReflectionMapping: 'equirectangular',
    Color,
    Vector3,
  };
});

vi.mock('three/examples/jsm/lights/RectAreaLightUniformsLib.js', () => ({
  RectAreaLightUniformsLib: { init: vi.fn() },
}));

vi.mock('three/examples/jsm/objects/Sky.js', () => ({
  Sky: class {
    scale = { setScalar: vi.fn() };
    material = { uniforms: { turbidity: { value: 0 }, rayleigh: { value: 0 }, mieCoefficient: { value: 0 }, mieDirectionalG: { value: 0 }, sunPosition: { value: { copy: vi.fn() } } } };
  },
}));

import * as THREE from 'three';
import { EnvironmentManager } from './EnvironmentManager.js';

function makeManager() {
  const scene = new THREE.Scene();
  const renderer = {
    domElement: document.createElement('canvas'),
    shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false },
  } as unknown as THREE.WebGLRenderer;
  const mgr = new EnvironmentManager(scene, renderer);
  mgr.setup();
  return { mgr, scene, renderer };
}

describe('EnvironmentManager', () => {
  beforeEach(() => {
    (THREE.DataTexture as unknown as { instances: unknown[] }).instances.length = 0;
    (THREE.PMREMGenerator as unknown as { calls: unknown[]; envTextures: unknown[] }).calls.length = 0;
    (THREE.PMREMGenerator as unknown as { envTextures: unknown[] }).envTextures.length = 0;
  });

  function addedObjects(scene: THREE.Scene) {
    return (scene.add as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
  }

  function findDirLight(scene: THREE.Scene) {
    return addedObjects(scene).find((o) => o.castShadow === true)!;
  }

  function findAmbientLight(scene: THREE.Scene) {
    return addedObjects(scene).find((o) => o instanceof THREE.AmbientLight)!;
  }

  function findHemisphereLight(scene: THREE.Scene) {
    return addedObjects(scene).find((o) => o instanceof THREE.HemisphereLight)!;
  }

  function findFillLight(scene: THREE.Scene) {
    return addedObjects(scene).find((o) => o instanceof THREE.DirectionalLight && !o.castShadow)!;
  }

  function findBounceLights(scene: THREE.Scene) {
    return addedObjects(scene).filter((o) => o instanceof THREE.DirectionalLight && !o.castShadow).slice(1);
  }

  it('setup: 阴影贴图改为按需更新', () => {
    const { renderer } = makeManager();
    expect(renderer.shadowMap.autoUpdate).toBe(false);
    expect(renderer.shadowMap.needsUpdate).toBe(true);
  });

  it('setup: 生成一次等距柱状方向性环境，天空亮于地面', () => {
    const { scene } = makeManager();
    const texture = (THREE.DataTexture as unknown as { instances: Array<{ data: Float32Array; mapping: string; colorSpace: string }> }).instances[0];
    expect((THREE.PMREMGenerator as unknown as { calls: unknown[] }).calls).toHaveLength(1);
    expect(texture.mapping).toBe(THREE.EquirectangularReflectionMapping);
    expect(texture.colorSpace).toBe(THREE.LinearSRGBColorSpace);
    const top = texture.data[0] + texture.data[1] + texture.data[2];
    const bottomOffset = (texture.data.length / 4 - 1) * 4;
    const bottom = texture.data[bottomOffset] + texture.data[bottomOffset + 1] + texture.data[bottomOffset + 2];
    expect(top).toBeGreaterThan(bottom * 2);
    expect(scene.environment).not.toBeNull();
    expect(scene.environmentIntensity).toBe(1.1);
  });

  it('静态预设：太阳为主，环境/半球与双向补光', () => {
    const { scene } = makeManager();
    expect(findDirLight(scene).intensity).toBe(3.4);
    expect(findAmbientLight(scene).intensity).toBe(0.08);
    expect(findHemisphereLight(scene).intensity).toBe(0.45);
    expect(findFillLight(scene).intensity).toBe(0.8);
    expect(findBounceLights(scene).map((light) => light.intensity)).toEqual([0.65, 1.2]);
  });

  it('日照开启：白天主光可见，位置在太阳方向 × 60', () => {
    const { mgr, scene, renderer } = makeManager();
    mgr.setSunlightEnabled(true);
    mgr.setSolarState({ altitudeDeg: 45, azimuthDeg: 180 });
    const state = mgr.getLightingState();
    expect(state.isNight).toBe(false);
    expect(state.altitudeDeg).toBe(45);

    const dirLight = findDirLight(scene);
    expect(dirLight).toBeDefined();
    expect(dirLight.visible).toBe(true);
    expect(Math.abs(dirLight.position.x)).toBeLessThan(1e-6);
    expect(dirLight.position.y).toBeCloseTo(42.4264, 1);
    expect(dirLight.position.z).toBeCloseTo(42.4264, 1);
    expect(dirLight.intensity).toBeCloseTo(0.3 + 0.7 * Math.sin(Math.PI / 4), 4);
    expect(findAmbientLight(scene).intensity).toBeCloseTo(0.55 * 0.18, 6);
    expect(findHemisphereLight(scene).intensity).toBeCloseTo(0.45 * dirLight.intensity, 6);
    expect((scene.background as unknown as { hex: string }).hex).toBe('#1a1a20');
    expect(renderer.shadowMap.needsUpdate).toBe(true);
  });

  it('日照环境按 10° 高度角缓存，同档不重复生成 PMREM', () => {
    const { mgr } = makeManager();
    const calls = (THREE.PMREMGenerator as unknown as { calls: unknown[] }).calls;
    mgr.setSunlightEnabled(true);
    mgr.setSolarState({ altitudeDeg: 45, azimuthDeg: 180 });
    const after45 = calls.length;
    mgr.setSolarState({ altitudeDeg: 47, azimuthDeg: 190 });
    expect(calls).toHaveLength(after45);
    mgr.setSolarState({ altitudeDeg: 66, azimuthDeg: 200 });
    expect(calls).toHaveLength(after45 + 1);
  });

  it('关闭日照：恢复静态环境贴图，不把日照档位残留为默认', () => {
    const { mgr, scene } = makeManager();
    const staticEnv = scene.environment;
    mgr.setSunlightEnabled(true);
    mgr.setSolarState({ altitudeDeg: 45, azimuthDeg: 180 });
    expect(scene.environment).not.toBe(staticEnv);
    mgr.setSunlightEnabled(false);
    expect(scene.environment).toBe(staticEnv);
  });

  it('日照开启：夜间关闭全局光，只保留室内照明与暖反弹', () => {
    const { mgr, scene } = makeManager();
    mgr.setSunlightEnabled(true);
    mgr.setSolarState({ altitudeDeg: -10, azimuthDeg: 0 });
    expect(mgr.getLightingState().isNight).toBe(true);

    const dirLight = findDirLight(scene);
    expect(dirLight).toBeDefined();
    expect(dirLight.visible).toBe(false);
    expect(dirLight.intensity).toBe(0);
    // 夜版保留 3000K 漫反射反弹近似（ambient 0.04 / hemisphere 0.08 / 天花反弹 0.78），非全黑
    expect(findAmbientLight(scene).intensity).toBe(0.04);
    expect(findHemisphereLight(scene).intensity).toBe(0.08);
    expect(findFillLight(scene).intensity).toBe(0);
    expect(findBounceLights(scene).map((light) => light.intensity)).toEqual([0.78, 0]);
    expect(scene.environment).toBeNull();
    expect((scene.background as unknown as { hex: string }).hex).toBe('#0a0a18');
  });

  it('关闭日照模拟：夜间时刻和手动夜景都关闭全局照明（保留暖反弹）', () => {
    const { mgr, scene } = makeManager();
    mgr.setSolarState({ altitudeDeg: -10, azimuthDeg: 0 });
    expect(mgr.getLightingState().isNight).toBe(true);

    const dirLight = findDirLight(scene);
    expect(dirLight.visible).toBe(false);
    expect(dirLight.intensity).toBe(0);
    // 夜版保留 3000K 漫反射反弹近似（ambient 0.04 / hemisphere 0.08 / 天花反弹 0.78），非全黑
    expect(findAmbientLight(scene).intensity).toBe(0.04);
    expect(findHemisphereLight(scene).intensity).toBe(0.08);
    expect(findFillLight(scene).intensity).toBe(0);
    expect(findBounceLights(scene).map((light) => light.intensity)).toEqual([0.78, 0]);
    expect(scene.environment).toBeNull();
    expect((scene.background as unknown as { hex: string }).hex).toBe('#0a0a18');

    mgr.setSolarState({ altitudeDeg: 45, azimuthDeg: 180 });
    expect(dirLight.visible).toBe(true);
    expect(dirLight.intensity).toBe(3.4);
    expect(findAmbientLight(scene).intensity).toBe(0.08);

    mgr.setInteriorOnlyNightPreview(true);
    expect(dirLight.visible).toBe(false);
    expect(dirLight.intensity).toBe(0);
    // 夜版保留 3000K 漫反射反弹近似（ambient 0.04 / hemisphere 0.08 / 天花反弹 0.78），非全黑
    expect(findAmbientLight(scene).intensity).toBe(0.04);
    expect(findHemisphereLight(scene).intensity).toBe(0.08);
    expect(findFillLight(scene).intensity).toBe(0);
    expect(findBounceLights(scene).map((light) => light.intensity)).toEqual([0.78, 0]);
    expect(scene.environment).toBeNull();
    mgr.setInteriorOnlyNightPreview(false);
    expect(dirLight.visible).toBe(true);
    expect(dirLight.intensity).toBe(3.4);
  });

  it('关闭日照：恢复静态预设', () => {
    const { mgr, scene } = makeManager();
    mgr.setSunlightEnabled(true);
    mgr.setSolarState({ altitudeDeg: 45, azimuthDeg: 180 });
    mgr.setSunlightEnabled(false);

    const dirLight = findDirLight(scene);
    expect(dirLight.visible).toBe(true);
    expect(dirLight.intensity).toBe(3.4);
    expect(dirLight.position.x).toBe(12);
    expect(dirLight.position.y).toBe(20);
    expect(dirLight.position.z).toBe(-8);
    expect(findAmbientLight(scene).intensity).toBe(0.08);
    expect(findHemisphereLight(scene).intensity).toBe(0.45);
    expect((scene.background as unknown as { hex: string }).hex).toBe('#1a1a20');
  });

  it('requestShadowUpdate 置 needsUpdate', () => {
    const { mgr, renderer } = makeManager();
    renderer.shadowMap.needsUpdate = false;
    mgr.requestShadowUpdate();
    expect(renderer.shadowMap.needsUpdate).toBe(true);
  });

  it('dispose: 清理静态与日照环境贴图', () => {
    const { mgr, scene } = makeManager();
    mgr.setSunlightEnabled(true);
    mgr.setSolarState({ altitudeDeg: 45, azimuthDeg: 180 });
    const textures = (THREE.PMREMGenerator as unknown as { envTextures: Array<{ dispose: ReturnType<typeof vi.fn> }> }).envTextures;
    mgr.dispose();
    expect(scene.environment).toBeNull();
    expect(textures.every((texture) => texture.dispose.mock.calls.length === 1)).toBe(true);
  });

  it('setTimeOfDay 已移除', () => {
    const { mgr } = makeManager();
    expect((mgr as unknown as Record<string, unknown>).setTimeOfDay).toBeUndefined();
  });
});
