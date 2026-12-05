import {
  Camera,
  Color,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { SceneGBufferPass } from './SceneGBufferPass.js';
import {
  applyAoFragmentShader,
  fullscreenVertexShader,
  outlineFragmentShader,
} from './shaders.js';

class ApplyAoPass extends Pass {
  readonly material: ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;

  constructor(glassMask: WebGLRenderTarget['texture']) {
    super();
    this.material = new ShaderMaterial({
      uniforms: {
        tAo: { value: null },
        tOriginal: { value: null },
        tGlassMask: { value: glassMask },
        uIntensity: { value: 1.5 },
      },
      vertexShader: fullscreenVertexShader,
      fragmentShader: applyAoFragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.material.uniforms.tAo.value = readBuffer.texture;
    this.material.uniforms.tOriginal.value = writeBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }

  dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

class OutlinePass extends Pass {
  readonly material: ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  private camera: PerspectiveCamera | OrthographicCamera;
  private readonly gbuffer: SceneGBufferPass;

  constructor(camera: PerspectiveCamera | OrthographicCamera, gbuffer: SceneGBufferPass) {
    super();
    this.camera = camera;
    this.gbuffer = gbuffer;
    this.material = new ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tNormal: { value: gbuffer.normalRenderTarget.texture },
        tDepth: { value: gbuffer.depthTexture },
        tGlassMask: { value: gbuffer.glassMaskRenderTarget.texture },
        uResolution: { value: new Vector2(1, 1) },
        uNear: { value: camera.near },
        uFar: { value: camera.far },
        uColor: { value: new Color('#2b2f33') },
        uOpacity: { value: 0.82 },
      },
      vertexShader: fullscreenVertexShader,
      fragmentShader: outlineFragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  setCamera(camera: PerspectiveCamera | OrthographicCamera): void {
    this.camera = camera;
  }

  render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    this.material.uniforms.uNear.value = this.camera.near;
    this.material.uniforms.uFar.value = this.camera.far;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }

  setSize(width: number, height: number): void {
    this.material.uniforms.uResolution.value.set(width, height);
  }

  dispose(): void {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

export interface RenderPostPipelineOptions {
  scene: Scene;
  camera: PerspectiveCamera | OrthographicCamera;
  renderer: WebGLRenderer;
  includedRoots: Object3D[];
  includedObjectTypes: string[];
  glassMeshes: () => Object3D[];
}

/** On-demand RenderPass → G-buffer → GTAO → depth/normal outline → OutputPass. */
export class RenderPostPipeline {
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly gbufferPass: SceneGBufferPass;
  private readonly aoPass: GTAOPass;
  private readonly applyAoPass: ApplyAoPass;
  private readonly outlinePass: OutlinePass;
  private readonly outputPass: OutputPass;
  private camera: PerspectiveCamera | OrthographicCamera;
  private aoEnabled = true;

  constructor(options: RenderPostPipelineOptions) {
    const { scene, camera, renderer, includedRoots, includedObjectTypes, glassMeshes } = options;
    this.camera = camera;
    const size = renderer.getSize(new Vector2());
    const pixelRatio = renderer.getPixelRatio();
    this.composer = new EffectComposer(renderer);
    const samples = Math.min(4, renderer.capabilities.maxSamples);
    this.composer.renderTarget1.samples = samples;
    this.composer.renderTarget2.samples = samples;
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(size.x, size.y);

    this.renderPass = new RenderPass(scene, camera);
    this.gbufferPass = new SceneGBufferPass(
      scene,
      camera,
      Math.max(1, Math.round(size.x * pixelRatio)),
      Math.max(1, Math.round(size.y * pixelRatio)),
      includedRoots,
      includedObjectTypes,
      glassMeshes,
    );
    this.aoPass = new GTAOPass(
      scene,
      camera,
      Math.max(1, Math.round(size.x * pixelRatio)),
      Math.max(1, Math.round(size.y * pixelRatio)),
    );
    // r166 的构造函数在传入外部 G-buffer 时会访问尚未创建的 internal normalRenderTarget；
    // 先让它建内部目标，再替换为共享 prepass，避免 three 自带 API 的空引用。
    this.aoPass.setGBuffer(this.gbufferPass.depthTexture, this.gbufferPass.normalRenderTarget.texture);
    this.aoPass.output = GTAOPass.OUTPUT.Denoise;
    this.aoPass.updateGtaoMaterial({
      radius: 1.3,
      distanceExponent: 1,
      thickness: 0.8,
      distanceFallOff: 1,
      scale: 1.4,
      samples: 16,
      screenSpaceRadius: false,
    });
    this.aoPass.updatePdMaterial({ lumaPhi: 8, depthPhi: 2, normalPhi: 3, radius: 4, samples: 16 });
    this.applyAoPass = new ApplyAoPass(this.gbufferPass.glassMaskRenderTarget.texture);
    this.outlinePass = new OutlinePass(camera, this.gbufferPass);
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.gbufferPass);
    this.composer.addPass(this.aoPass);
    this.composer.addPass(this.applyAoPass);
    this.composer.addPass(this.outlinePass);
    this.composer.addPass(this.outputPass);
  }

  setAoEnabled(enabled: boolean): void {
    this.aoEnabled = enabled;
    this.aoPass.enabled = enabled;
    this.applyAoPass.enabled = enabled;
  }

  isAoEnabled(): boolean {
    return this.aoEnabled;
  }

  /**
   * 出帧相机可切换（俯视模式是正交相机）：法线 / 深度 G-buffer、遮蔽、轮廓线必须与颜色 pass 同机位。
   * GTAO 着色器按投影类型分支（PERSPECTIVE_CAMERA 宏在构造时定死），切换投影类型要同步宏并重编译。
   */
  setCamera(camera: Camera): void {
    if (this.camera === camera) return;
    // 失败即抛：轮廓线要读 near / far、GTAO 按投影类型分支，放行一台别的相机只会得到一张错图而无人知晓。
    if (!(camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera)) {
      throw new Error(`RenderPostPipeline.setCamera: 只接受透视 / 正交相机，收到 ${camera.type}`);
    }
    this.camera = camera;
    this.renderPass.camera = camera;
    this.gbufferPass.setCamera(camera);
    this.aoPass.camera = camera;
    const perspective = camera instanceof PerspectiveCamera ? 1 : 0;
    if (this.aoPass.gtaoMaterial.defines.PERSPECTIVE_CAMERA !== perspective) {
      this.aoPass.gtaoMaterial.defines.PERSPECTIVE_CAMERA = perspective;
      this.aoPass.gtaoMaterial.needsUpdate = true;
    }
    this.outlinePass.setCamera(camera);
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  render(): void {
    this.composer.render(0);
  }

  dispose(): void {
    this.gbufferPass.dispose();
    this.aoPass.dispose();
    this.applyAoPass.dispose();
    this.outlinePass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
  }
}
