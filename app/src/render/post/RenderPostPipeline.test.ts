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
  RenderPass: class {
    kind = 'render';
    camera: unknown = null;
    setSize = vi.fn();
  },
}));

vi.mock('three/examples/jsm/postprocessing/GTAOPass.js', () => ({
  GTAOPass: class {
    static OUTPUT = { Denoise: 5, Off: 0 };
    kind = 'gtao';
    enabled = true;
    output = 0;
    camera: unknown;
    width: number;
    height: number;
    gtaoMap = {};
    gtaoMaterial = { defines: { PERSPECTIVE_CAMERA: 1 }, needsUpdate: false };
    setGBuffer = vi.fn();
    updateGtaoMaterial = vi.fn();
    updatePdMaterial = vi.fn();
    setSize = vi.fn();
    dispose = vi.fn();
    constructor(_scene: unknown, camera: unknown, width: number, height: number) {
      this.camera = camera;
      this.width = width;
      this.height = height;
    }
  },
}));

vi.mock('three/examples/jsm/postprocessing/OutputPass.js', () => ({
  OutputPass: class { kind = 'output'; setSize = vi.fn(); dispose = vi.fn(); },
}));

import { RenderPostPipeline } from './RenderPostPipeline.js';
import { outlineEdgeFragmentShader, outlineFragmentShader } from './shaders.js';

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

type MockGtaoPass = {
  camera: unknown;
  gtaoMaterial: { defines: { PERSPECTIVE_CAMERA: number }; needsUpdate: boolean };
};

type OutlineEdgeMaterial = {
  uniforms: { uProjectionInverse: { value: THREE.Matrix4 } };
};

describe('RenderPostPipeline', () => {
  beforeEach(() => {
    composerMocks.instances.length = 0;
  });

  it('pass 顺序为 Render → G-buffer → 双尺度 GTAO → AO 合成 → FXAA → 轮廓线 → Output', () => {
    const { composer } = makePipeline();
    expect((composer.passes as Array<{ kind?: string; constructor: { name: string } }>).map((pass) => pass.kind ?? pass.constructor.name)).toEqual([
      'render',
      'SceneGBufferPass',
      'gtao',
      'gtao',
      'ApplyAoPass',
      'ShaderPass',
      'OutlinePass',
      'output',
    ]);
  });

  it('合成与 G-buffer 目标启用 MSAA，FXAA 像素比与尺寸同步', () => {
    const { pipeline, composer } = makePipeline(2);
    expect(composer.renderTarget1.samples).toBe(2);
    expect(composer.renderTarget2.samples).toBe(2);
    const gbuffer = composer.passes[1] as { normalRenderTarget: { samples: number } };
    expect(gbuffer.normalRenderTarget.samples).toBe(2);
    expect(composer.setPixelRatio).toHaveBeenCalledWith(2);
    expect(composer.setSize).toHaveBeenCalledWith(800, 500);

    const fxaa = composer.passes[5] as { material: { uniforms: { resolution: { value: THREE.Vector2 } } } };
    expect(fxaa.material.uniforms.resolution.value.x).toBeCloseTo(1 / 1600);
    expect(fxaa.material.uniforms.resolution.value.y).toBeCloseTo(1 / 1000);
    pipeline.setSize(1000, 600, 1.5);
    expect(composer.setPixelRatio).toHaveBeenLastCalledWith(1.5);
    expect(composer.setSize).toHaveBeenLastCalledWith(1000, 600);
    expect(fxaa.material.uniforms.resolution.value.x).toBeCloseTo(1 / 1500);
    expect(fxaa.material.uniforms.resolution.value.y).toBeCloseTo(1 / 900);
    const outline = composer.passes[6] as {
      setSize: (width: number, height: number) => void;
      edgeRenderTarget: { width: number; height: number };
    };
    outline.setSize(1500, 900);
    expect(outline.edgeRenderTarget.width).toBe(1500);
    expect(outline.edgeRenderTarget.height).toBe(900);
  });

  it('setCamera 同步 Render/G-buffer/GTAO/轮廓线相机与投影，同相机改投影不重编译 GTAO', () => {
    // GTAO 的 near / far / 投影矩阵由 three 的 GTAOPass.render() 每帧从它自己的 camera 取，这里只换相机引用与投影类型宏。
    const { pipeline, composer } = makePipeline();
    const ortho = new THREE.OrthographicCamera(-4, 4, 3, -3, 0.1, 50);
    ortho.updateProjectionMatrix();
    pipeline.setCamera(ortho);

    const render = composer.passes[0] as { camera: unknown };
    const contact = composer.passes[2] as MockGtaoPass;
    const broad = composer.passes[3] as MockGtaoPass;
    const outline = composer.passes[6] as { edgeMaterial: OutlineEdgeMaterial };
    expect(render.camera).toBe(ortho);
    expect(contact.camera).toBe(ortho);
    expect(broad.camera).toBe(ortho);
    expect(contact.gtaoMaterial.defines.PERSPECTIVE_CAMERA).toBe(0);
    expect(outline.edgeMaterial.uniforms.uProjectionInverse.value.equals(ortho.projectionMatrixInverse)).toBe(true);

    // 同一台相机只改投影（俯视缩放）：宏不变、不重编译；轮廓线的投影逆矩阵跟着变
    contact.gtaoMaterial.needsUpdate = false;
    ortho.zoom = 2;
    ortho.updateProjectionMatrix();
    pipeline.setCamera(ortho);
    expect(contact.gtaoMaterial.needsUpdate).toBe(false);
    expect(outline.edgeMaterial.uniforms.uProjectionInverse.value.equals(ortho.projectionMatrixInverse)).toBe(true);
  });

  it('轮廓线使用平面预测/折痕边，并在合成前做 3×3 最大滤波', () => {
    expect(outlineEdgeFragmentShader).toContain('uniform mat4 uProjectionInverse');
    expect(outlineEdgeFragmentShader).toContain('float planeEdge(vec2 uvC, vec2 uvN, vec3 Nc)');
    expect(outlineEdgeFragmentShader).toContain('vec3 pred = Pn * (dot(Nc, Pc) / denom);');
    expect(outlineEdgeFragmentShader).toContain('float eps = 0.010 * abs(Pc.z) + 0.004;');
    expect(outlineEdgeFragmentShader).toContain('smoothstep(0.30, 0.60, normalDelta)');
    expect(outlineEdgeFragmentShader).toContain('if (glass > 0.5) return crease;');
    expect(outlineEdgeFragmentShader).not.toContain('for (');
    expect(outlineEdgeFragmentShader).not.toContain('relative');
    expect(outlineFragmentShader).toContain('float centerEdge = texture2D(tEdge, vUv).r;');
    expect(outlineFragmentShader.match(/texture2D\(tEdge/g)).toHaveLength(9);
    expect(outlineFragmentShader).toContain('float edge = max(centerEdge, 0.50 * neighborEdge);');
    expect(outlineFragmentShader).toContain('smoothstep(0.35, 0.75, edge)');
  });

  it('关闭 AO 只停双尺度 GTAO 与合成，G-buffer 和轮廓线继续运行', () => {
    const { pipeline, composer } = makePipeline();
    const [, gbuffer, contactGtao, broadGtao, applyAo, , outline] = composer.passes as Array<{ enabled: boolean }>;
    pipeline.setAoEnabled(false);
    expect(contactGtao.enabled).toBe(false);
    expect(broadGtao.enabled).toBe(false);
    expect(applyAo.enabled).toBe(false);
    expect(gbuffer.enabled).toBe(true);
    expect(outline.enabled).toBe(true);
    expect(pipeline.isAoEnabled()).toBe(false);
    pipeline.setAoEnabled(true);
    expect(contactGtao.enabled).toBe(true);
    expect(broadGtao.enabled).toBe(true);
    expect(applyAo.enabled).toBe(true);
  });

  it('setCamera：换出帧相机时各 pass 同步；投影类型变了才重编译 GTAO', () => {
    const { pipeline, composer, camera } = makePipeline();
    // pass 顺序：Render → G-buffer → GTAO ×2 → AO 合成 → FXAA → 轮廓线 → Output
    const [render, gbuffer, gtao, , , , outline] = composer.passes as Array<{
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

    // 同一台相机每帧重复设置：同步照做（几个引用赋值），但不重编译
    material().needsUpdate = false;
    pipeline.setCamera(ortho);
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
