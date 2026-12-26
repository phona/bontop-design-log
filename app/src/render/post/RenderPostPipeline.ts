import {
  Camera,
  Color,
  Matrix4,
  NearestFilter,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import { SceneGBufferPass } from './SceneGBufferPass.js';
import {
  applyAoFragmentShader,
  fullscreenVertexShader,
  outlineEdgeFragmentShader,
  outlineFragmentShader,
} from './shaders.js';

class ApplyAoPass extends Pass {
  readonly material: ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;

  constructor(contactAo: WebGLRenderTarget['texture'], broadAo: WebGLRenderTarget['texture'], glassMask: WebGLRenderTarget['texture'], normal: WebGLRenderTarget['texture']) {
    super();
    this.material = new ShaderMaterial({
      uniforms: {
        tContactAo: { value: contactAo },
        tBroadAo: { value: broadAo },
        tOriginal: { value: null },
        tGlassMask: { value: glassMask },
        tNormal: { value: normal },
        uContactIntensity: { value: 0.65 },
        uBroadIntensity: { value: 0.9 },
      },
      vertexShader: fullscreenVertexShader,
      fragmentShader: applyAoFragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.material.uniforms.tOriginal.value = readBuffer.texture;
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
  readonly edgeMaterial: ShaderMaterial;
  private readonly fsQuad: FullScreenQuad;
  private readonly edgeFsQuad: FullScreenQuad;
  private readonly edgeRenderTarget: WebGLRenderTarget;
  private camera: PerspectiveCamera | OrthographicCamera;

  constructor(camera: PerspectiveCamera | OrthographicCamera, gbuffer: SceneGBufferPass) {
    super();
    this.camera = camera;
    this.edgeRenderTarget = new WebGLRenderTarget(1, 1, {
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      type: UnsignedByteType,
      format: RGBAFormat,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.edgeRenderTarget.texture.name = 'RenderPost.outlineEdge';
    this.edgeMaterial = new ShaderMaterial({
      uniforms: {
        tNormal: { value: gbuffer.normalRenderTarget.texture },
        tDepth: { value: gbuffer.depthTexture },
        tGlassMask: { value: gbuffer.glassMaskRenderTarget.texture },
        uResolution: { value: new Vector2(1, 1) },
        uProjectionInverse: { value: new Matrix4() },
      },
      vertexShader: fullscreenVertexShader,
      fragmentShader: outlineEdgeFragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.edgeFsQuad = new FullScreenQuad(this.edgeMaterial);
    this.material = new ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tEdge: { value: this.edgeRenderTarget.texture },
        uResolution: { value: new Vector2(1, 1) },
        uColor: { value: new Color('#2b2f33') },
        uOpacity: { value: 0.82 },
        uBlackFloor: { value: 0.04 },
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
    this.edgeMaterial.uniforms.uProjectionInverse.value.copy(camera.projectionMatrixInverse);
  }

  render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    this.edgeMaterial.uniforms.uProjectionInverse.value.copy(this.camera.projectionMatrixInverse);
    renderer.setRenderTarget(this.edgeRenderTarget);
    this.edgeFsQuad.render(renderer);
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }

  setSize(width: number, height: number): void {
    this.edgeRenderTarget.setSize(width, height);
    this.edgeMaterial.uniforms.uResolution.value.set(width, height);
    this.material.uniforms.uResolution.value.set(width, height);
  }

  dispose(): void {
    this.edgeRenderTarget.dispose();
    this.edgeMaterial.dispose();
    this.edgeFsQuad.dispose();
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

/** On-demand RenderPass → G-buffer → two-scale GTAO → AO 合成 → FXAA → outline → OutputPass. */
export class RenderPostPipeline {
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly gbufferPass: SceneGBufferPass;
  private readonly contactAoPass: GTAOPass;
  private readonly broadAoPass: GTAOPass;
  private readonly applyAoPass: ApplyAoPass;
  private readonly outlinePass: OutlinePass;
  private readonly outputPass: OutputPass;
  private readonly fxaaPass: ShaderPass;
  private camera: PerspectiveCamera | OrthographicCamera;
  private aoEnabled = true;

  constructor(options: RenderPostPipelineOptions) {
    const { scene, camera, renderer, includedRoots, includedObjectTypes, glassMeshes } = options;
    this.camera = camera;
    const size = renderer.getSize(new Vector2());
    const pixelRatio = renderer.getPixelRatio();
    const width = Math.max(1, Math.round(size.x * pixelRatio));
    const height = Math.max(1, Math.round(size.y * pixelRatio));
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
      width,
      height,
      includedRoots,
      includedObjectTypes,
      glassMeshes,
      samples,
    );
    this.contactAoPass = this.createAoPass(scene, camera, width, height, {
      radius: 0.28,
      distanceExponent: 1,
      thickness: 0.35,
      distanceFallOff: 1,
      scale: 1.2,
      samples: 32,
      screenSpaceRadius: false,
    }, { lumaPhi: 12, depthPhi: 4, normalPhi: 6, radius: 8, samples: 32 });
    this.broadAoPass = this.createAoPass(scene, camera, width, height, {
      radius: 2.5,
      distanceExponent: 1,
      thickness: 0.8,
      distanceFallOff: 1,
      scale: 1.2,
      samples: 16,
      screenSpaceRadius: false,
    }, { lumaPhi: 8, depthPhi: 2, normalPhi: 3, radius: 4, samples: 16 });
    this.applyAoPass = new ApplyAoPass(
      this.contactAoPass.gtaoMap,
      this.broadAoPass.gtaoMap,
      this.gbufferPass.glassMaskRenderTarget.texture,
      this.gbufferPass.normalRenderTarget.texture,
    );
    this.outlinePass = new OutlinePass(camera, this.gbufferPass);
    this.outputPass = new OutputPass();
    this.fxaaPass = new ShaderPass(FXAAShader);

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.gbufferPass);
    this.composer.addPass(this.contactAoPass);
    this.composer.addPass(this.broadAoPass);
    this.composer.addPass(this.applyAoPass);
    this.composer.addPass(this.fxaaPass);
    this.composer.addPass(this.outlinePass);
    this.composer.addPass(this.outputPass);
    this.updateFxaaResolution(size.x, size.y, pixelRatio);
  }

  private createAoPass(
    scene: Scene,
    camera: PerspectiveCamera | OrthographicCamera,
    width: number,
    height: number,
    gtao: Parameters<GTAOPass['updateGtaoMaterial']>[0],
    denoise: Parameters<GTAOPass['updatePdMaterial']>[0],
  ): GTAOPass {
    const pass = new GTAOPass(scene, camera, width, height);
    // r166 的构造函数在传入外部 G-buffer 时会访问尚未创建的 internal normalRenderTarget；
    // 先让它建内部目标，再替换为共享 prepass，避免 three 自带 API 的空引用。
    pass.setGBuffer(this.gbufferPass.depthTexture, this.gbufferPass.normalRenderTarget.texture);
    pass.output = GTAOPass.OUTPUT.Off;
    pass.needsSwap = false;
    pass.updateGtaoMaterial(gtao);
    pass.updatePdMaterial(denoise);
    return pass;
  }

  private updateFxaaResolution(width: number, height: number, pixelRatio: number): void {
    this.fxaaPass.material.uniforms.resolution.value.set(
      1 / Math.max(1, width * pixelRatio),
      1 / Math.max(1, height * pixelRatio),
    );
  }

  setAoEnabled(enabled: boolean): void {
    this.aoEnabled = enabled;
    this.contactAoPass.enabled = enabled;
    this.broadAoPass.enabled = enabled;
    this.applyAoPass.enabled = enabled;
  }

  isAoEnabled(): boolean {
    return this.aoEnabled;
  }

  /** 轮廓描边开关：完成面呈现模式关描边（黑边会把封板/裙边读成堆叠盒子），工程视图保持开。 */
  setOutlineEnabled(enabled: boolean): void {
    this.outlinePass.enabled = enabled;
  }

  isOutlineEnabled(): boolean {
    return this.outlinePass.enabled;
  }

  /**
   * 出帧相机可切换（俯视模式是正交相机）：法线 / 深度 G-buffer、遮蔽、轮廓线必须与颜色 pass 同机位。
   * GTAO 着色器按投影类型分支（PERSPECTIVE_CAMERA 宏在构造时定死），切换投影类型要同步宏并重编译。
   */
  setCamera(camera: Camera): void {
    // 失败即抛：轮廓线要读 near / far、GTAO 按投影类型分支，放行一台别的相机只会得到一张错图而无人知晓。
    if (!(camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera)) {
      throw new Error(`RenderPostPipeline.setCamera: 只接受透视 / 正交相机，收到 ${camera.type}`);
    }
    this.camera = camera;
    this.renderPass.camera = camera;
    this.gbufferPass.setCamera(camera);
    const perspective = camera instanceof PerspectiveCamera ? 1 : 0;
    for (const pass of [this.contactAoPass, this.broadAoPass]) {
      pass.camera = camera;
      if (pass.gtaoMaterial.defines.PERSPECTIVE_CAMERA !== perspective) {
        pass.gtaoMaterial.defines.PERSPECTIVE_CAMERA = perspective;
        pass.gtaoMaterial.needsUpdate = true;
      }
    }
    this.outlinePass.setCamera(camera);
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.updateFxaaResolution(width, height, pixelRatio);
  }

  render(): void {
    this.composer.render(0);
  }

  dispose(): void {
    this.gbufferPass.dispose();
    this.contactAoPass.dispose();
    this.broadAoPass.dispose();
    this.applyAoPass.dispose();
    this.outlinePass.dispose();
    this.outputPass.dispose();
    this.fxaaPass.dispose();
    this.composer.dispose();
  }
}
