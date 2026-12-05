import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';

const composerMocks = vi.hoisted(() => ({
  instances: [] as Array<{
    passes: unknown[];
    renderTarget1: { samples: number };
    renderTarget2: { samples: number };
    setPixelRatio: ReturnType<typeof vi.fn>;
    setSize: ReturnType<typeof vi.fn>;
    addPass: ReturnType<typeof vi.fn>;
    render: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock('three/examples/jsm/postprocessing/EffectComposer.js', () => ({
  EffectComposer: class {
    static instances = composerMocks.instances;
    passes: unknown[] = [];
    renderTarget1 = { samples: 0 };
    renderTarget2 = { samples: 0 };
    setPixelRatio = vi.fn();
    setSize = vi.fn();
    addPass = vi.fn((pass: unknown) => this.passes.push(pass));
    render = vi.fn();
    dispose = vi.fn();
    constructor() { composerMocks.instances.push(this); }
  },
}));

vi.mock('three/examples/jsm/postprocessing/RenderPass.js', () => ({
  RenderPass: class { kind = 'render'; setSize = vi.fn(); },
}));

vi.mock('three/examples/jsm/postprocessing/GTAOPass.js', () => ({
  GTAOPass: class {
    static OUTPUT = { Denoise: 5 };
    kind = 'gtao';
    enabled = true;
    output = 0;
    camera: unknown = null;
    gtaoMaterial = { defines: { PERSPECTIVE_CAMERA: 1 }, needsUpdate: false };
    setGBuffer = vi.fn();
    updateGtaoMaterial = vi.fn();
    updatePdMaterial = vi.fn();
    setSize = vi.fn();
    dispose = vi.fn();
  },
}));

vi.mock('three/examples/jsm/postprocessing/OutputPass.js', () => ({
  OutputPass: class { kind = 'output'; setSize = vi.fn(); dispose = vi.fn(); },
}));

import { RenderPostPipeline } from './RenderPostPipeline.js';

function makePipeline(maxSamples = 4) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1.6, 0.1, 200);
  const renderer = {
    getSize: () => new THREE.Vector2(800, 500),
    getPixelRatio: () => 2,
    capabilities: { maxSamples },
  } as unknown as THREE.WebGLRenderer;
  const exportRoot = new THREE.Group();
  const platform = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  platform.userData.type = 'platform';
  const pipeline = new RenderPostPipeline({
    scene,
    camera,
    renderer,
    includedRoots: [exportRoot],
    includedObjectTypes: ['platform'],
    glassMeshes: () => [],
  });
  return { pipeline, composer: composerMocks.instances.at(-1)!, camera };
}

describe('RenderPostPipeline', () => {
  beforeEach(() => {
    composerMocks.instances.length = 0;
  });

  it('pass 顺序为 Render → G-buffer → GTAO → AO 合成 → 轮廓线 → Output', () => {
    const { composer } = makePipeline();
    expect((composer.passes as Array<{ kind?: string; constructor: { name: string } }>).map((pass) => pass.kind ?? pass.constructor.name)).toEqual([
      'render',
      'SceneGBufferPass',
      'gtao',
      'ApplyAoPass',
      'OutlinePass',
      'output',
    ]);
  });

  it('合成目标启用 MSAA，像素比与尺寸同步', () => {
    const { pipeline, composer } = makePipeline(2);
    expect(composer.renderTarget1.samples).toBe(2);
    expect(composer.renderTarget2.samples).toBe(2);
    expect(composer.setPixelRatio).toHaveBeenCalledWith(2);
    expect(composer.setSize).toHaveBeenCalledWith(800, 500);
    pipeline.setSize(1000, 600, 1.5);
    expect(composer.setPixelRatio).toHaveBeenLastCalledWith(1.5);
    expect(composer.setSize).toHaveBeenLastCalledWith(1000, 600);
  });

  it('关闭 AO 只停 GTAO 与合成，G-buffer 和轮廓线继续运行', () => {
    const { pipeline, composer } = makePipeline();
    const [, gbuffer, gtao, applyAo, outline] = composer.passes as Array<{ enabled: boolean }>;
    pipeline.setAoEnabled(false);
    expect(gtao.enabled).toBe(false);
    expect(applyAo.enabled).toBe(false);
    expect(gbuffer.enabled).toBe(true);
    expect(outline.enabled).toBe(true);
    expect(pipeline.isAoEnabled()).toBe(false);
    pipeline.setAoEnabled(true);
    expect(gtao.enabled).toBe(true);
    expect(applyAo.enabled).toBe(true);
  });

  it('setCamera：换出帧相机时各 pass 同步；投影类型变了才重编译 GTAO', () => {
    const { pipeline, composer, camera } = makePipeline();
    const [render, gbuffer, gtao, , outline] = composer.passes as Array<{
      camera?: unknown;
      gtaoMaterial?: { defines: { PERSPECTIVE_CAMERA: number }; needsUpdate: boolean };
    }>;
    const material = () => gtao.gtaoMaterial!;
    const gbufferSpy = vi.spyOn(gbuffer as unknown as { setCamera: (c: unknown) => void }, 'setCamera');
    const outlineSpy = vi.spyOn(outline as unknown as { setCamera: (c: unknown) => void }, 'setCamera');
    const ortho = new THREE.OrthographicCamera(-8, 8, 5, -5, 0.1, 200);

    pipeline.setCamera(ortho);
    expect(render.camera).toBe(ortho);
    expect(gtao.camera).toBe(ortho);
    expect(gbufferSpy).toHaveBeenCalledWith(ortho);
    expect(outlineSpy).toHaveBeenCalledWith(ortho);
    expect(material().defines.PERSPECTIVE_CAMERA).toBe(0);
    expect(material().needsUpdate).toBe(true);

    // 同一台相机重复设置：不重复同步、不重编译
    material().needsUpdate = false;
    pipeline.setCamera(ortho);
    expect(gbufferSpy).toHaveBeenCalledTimes(1);
    expect(material().needsUpdate).toBe(false);

    // 换回透视相机：宏回到 1 并重编译
    pipeline.setCamera(camera);
    expect(material().defines.PERSPECTIVE_CAMERA).toBe(1);
    expect(material().needsUpdate).toBe(true);
    expect(render.camera).toBe(camera);
  });

  it('setCamera：收到透视 / 正交以外的相机直接抛错，不出错图', () => {
    const { pipeline } = makePipeline();
    expect(() => pipeline.setCamera(new THREE.Camera())).toThrow(/只接受透视 \/ 正交相机/);
  });

  it('按需出帧并释放全部 pass', () => {
    const { pipeline, composer } = makePipeline();
    pipeline.render();
    expect(composer.render).toHaveBeenCalledWith(0);
    const disposeSpies = composer.passes.slice(1).map((pass) => vi.spyOn(pass as { dispose: () => void }, 'dispose'));
    pipeline.dispose();
    expect(composer.dispose).toHaveBeenCalledTimes(1);
    for (const dispose of disposeSpies) {
      expect(dispose).toHaveBeenCalledTimes(1);
    }
  });
});
