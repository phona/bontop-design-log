import {
  Color,
  DepthFormat,
  DoubleSide,
  HalfFloatType,
  MeshBasicMaterial,
  MeshNormalMaterial,
  NearestFilter,
  Scene,
  Camera,
  Object3D,
  RGBAFormat,
  UnsignedByteType,
  UnsignedIntType,
  WebGLRenderer,
  WebGLRenderTarget,
  DepthTexture,
} from 'three';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';

/** Physical meshes only: no grid, annotation sprites, HUD or transparent glass in the G-buffer. */
export class SceneGBufferPass extends Pass {
  readonly normalRenderTarget: WebGLRenderTarget;
  readonly depthTexture: DepthTexture;
  readonly glassMaskRenderTarget: WebGLRenderTarget;

  private readonly scene: Scene;
  private camera: Camera;
  private readonly includedRoots: Set<Object3D>;
  private readonly includedObjectTypes: Set<string>;
  private readonly glassMeshes: () => Object3D[];
  // 预通道必须双面：老式吊顶分区（ceiling_zone_solid 的 slab）是法线朝上的单片板面，从室内往上看
  // 是背面；按 FrontSide 剔除后这块板不写深度/法线，被它挡住的腔内构件（插座盒、线管、远处结构）
  // 的边线与遮蔽就从吊顶底透出来，读成「底板透明、里面是空的」（2026-12-26 业主：第一人称空调
  // 内机底下全是空的）。收录集里的单片平面材质都是 DoubleSide、FrontSide 材质都是闭合实体
  // （背面永远在正面之后），双面预通道与颜色通道的可见面一致。
  private readonly normalMaterial = new MeshNormalMaterial({ side: DoubleSide });
  private readonly glassMaskMaterial = new MeshBasicMaterial({
    color: 0xffffff,
    side: DoubleSide,
    depthTest: false,
    depthWrite: false,
  });
  private readonly previousClearColor = new Color();

  constructor(
    scene: Scene,
    camera: Camera,
    width: number,
    height: number,
    includedRoots: Object3D[],
    includedObjectTypes: string[],
    glassMeshes: () => Object3D[],
    samples = 4,
  ) {
    super();
    this.needsSwap = false;
    this.scene = scene;
    this.camera = camera;
    this.includedRoots = new Set(includedRoots);
    this.includedObjectTypes = new Set(includedObjectTypes);
    this.glassMeshes = glassMeshes;

    this.depthTexture = new DepthTexture(width, height, UnsignedIntType);
    this.depthTexture.format = DepthFormat;
    this.normalRenderTarget = new WebGLRenderTarget(width, height, {
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      type: HalfFloatType,
      depthTexture: this.depthTexture,
      samples,
      resolveDepthBuffer: true,
    });
    this.normalRenderTarget.texture.name = 'RenderPost.normal';
    this.glassMaskRenderTarget = new WebGLRenderTarget(width, height, {
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      type: UnsignedByteType,
      format: RGBAFormat,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.glassMaskRenderTarget.texture.name = 'RenderPost.glassMask';
  }

  /** 出帧相机可切换（俯视为正交相机）；法线 / 深度必须与颜色 pass 同机位。 */
  setCamera(camera: Camera): void {
    this.camera = camera;
  }

  render(renderer: WebGLRenderer): void {
    const previousTarget = renderer.getRenderTarget();
    const previousAutoClear = renderer.autoClear;
    const previousAlpha = renderer.getClearAlpha();
    const previousOverride = this.scene.overrideMaterial;
    const previousBackground = this.scene.background;
    const previousCameraLayers = this.camera.layers.mask;
    const hidden: Array<{ object: Object3D; visible: boolean }> = [];
    const glassLayers: Array<{ object: Object3D; mask: number }> = [];

    try {
      renderer.getClearColor(this.previousClearColor);
      renderer.autoClear = false;
      this.scene.background = null;

      this.scene.traverse((object) => {
        const flags = object as Object3D & { isSprite?: boolean; isPoints?: boolean; isLine?: boolean; isMesh?: boolean };
        if (!flags.isMesh && !flags.isSprite && !flags.isPoints && !flags.isLine) return;
        const wasVisible = object.visible;
        hidden.push({ object, visible: wasVisible });
        object.visible = wasVisible && flags.isMesh === true && this.isIncluded(object);
      });
      for (const glass of this.glassMeshes()) {
        glassLayers.push({ object: glass, mask: glass.layers.mask });
        glass.layers.set(2);
      }

      this.camera.layers.set(0);
      this.scene.overrideMaterial = this.normalMaterial;
      renderer.setRenderTarget(this.normalRenderTarget);
      renderer.setClearColor(0x7777ff, 1);
      renderer.clear(true, true, true);
      renderer.render(this.scene, this.camera);

      this.camera.layers.set(2);
      this.scene.overrideMaterial = this.glassMaskMaterial;
      renderer.setRenderTarget(this.glassMaskRenderTarget);
      renderer.setClearColor(0x000000, 1);
      renderer.clear(true, false, false);
      renderer.render(this.scene, this.camera);
    } finally {
      this.scene.overrideMaterial = previousOverride;
      this.scene.background = previousBackground;
      this.camera.layers.mask = previousCameraLayers;
      for (const entry of glassLayers) entry.object.layers.mask = entry.mask;
      for (const entry of hidden) entry.object.visible = entry.visible;
      renderer.setClearColor(this.previousClearColor, previousAlpha);
      renderer.autoClear = previousAutoClear;
      renderer.setRenderTarget(previousTarget);
    }
  }

  private isIncluded(object: Object3D): boolean {
    let current: Object3D | null = object;
    while (current) {
      if (this.includedRoots.has(current)) return true;
      if (this.includedObjectTypes.has(String(current.userData?.type ?? ''))) return true;
      current = current.parent;
    }
    return false;
  }

  setSize(width: number, height: number): void {
    this.normalRenderTarget.setSize(width, height);
    this.glassMaskRenderTarget.setSize(width, height);
  }

  dispose(): void {
    this.normalRenderTarget.dispose();
    this.glassMaskRenderTarget.dispose();
    this.depthTexture.dispose();
    this.normalMaterial.dispose();
    this.glassMaskMaterial.dispose();
  }
}
