/**
 * TopDownView: 透视轨道与正投影俯视之间的薄壳。
 *
 * 进入：透视相机 dolly-zoom 到正上方，FOV 收窄到与正交视锥同取景，
 * 动画完成后切到 OrthographicCamera。退出：先按正交视锥反算透视 FOV，
 * 再动画回轨道位姿。中断由 CameraAnimator 留在当前位置并把 FOV 归到端点。
 */
import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraAnimator } from './CameraAnimator.js';

export interface TopDownViewOptions {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  orbitPosition: THREE.Vector3;
  orbitTarget: THREE.Vector3;
  topDownHeight?: number;
  durationMs?: number;
}

const DEFAULT_UP = new THREE.Vector3(0, 1, 0);
const TOP_DOWN_UP = new THREE.Vector3(0, 0, -1);
const FRAME_PADDING = 1.08;

export class TopDownView {
  private enabled = false;
  private orthographicActive = false;
  private readonly animator: CameraAnimator;
  private readonly perspectiveCamera: THREE.PerspectiveCamera;
  private readonly orthographicCamera: THREE.OrthographicCamera;
  private readonly controls: OrbitControls;
  private readonly options: Required<TopDownViewOptions>;
  private readonly orbitScreenSpacePanning: boolean;
  private onChange?: (enabled: boolean) => void;
  private frameRect: { minX: number; maxX: number; minZ: number; maxZ: number };

  constructor(
    animator: CameraAnimator,
    perspectiveCamera: THREE.PerspectiveCamera,
    orthographicCamera: THREE.OrthographicCamera,
    controls: OrbitControls,
    options: TopDownViewOptions,
  ) {
    this.animator = animator;
    this.perspectiveCamera = perspectiveCamera;
    this.orthographicCamera = orthographicCamera;
    this.controls = controls;
    this.orbitScreenSpacePanning = controls.screenSpacePanning;
    this.options = {
      topDownHeight: 30,
      durationMs: 400,
      ...options,
    };
    this.frameRect = { ...options.bounds };
    this.orthographicCamera.up.copy(TOP_DOWN_UP);

    this.animator.addOnComplete((mode) => {
      if (mode === 'top-down' && this.enabled) this.activateOrthographic();
      if (mode === 'orbit' && !this.enabled) this.restorePerspectiveControls();
    });
    this.animator.addOnInterrupt((mode) => {
      if (mode === 'orbit' && !this.enabled) this.restorePerspectiveControls();
    });
  }

  setOnChange(cb: (enabled: boolean) => void): void {
    this.onChange = cb;
  }

  get activeCamera(): THREE.Camera {
    return this.orthographicActive ? this.orthographicCamera : this.perspectiveCamera;
  }

  isOrthographicActive(): boolean {
    return this.orthographicActive;
  }

  updateBounds(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }): void {
    this.options.bounds = bounds;
    if (this.enabled) this.frameTopDown(bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ);
  }

  setAspect(aspect: number): void {
    if (!this.orthographicActive) return;
    this.configureOrthographic(this.frameRect, false);
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  toggle(): void {
    if (this.enabled) {
      this.disable();
    } else {
      this.enable();
    }
  }

  enable(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.orthographicActive = false;
    this.configureOrthographic(this.frameRect, true);
    const target = this.orthographicCamera.position.clone();
    this.perspectiveCamera.up.copy(DEFAULT_UP);
    this.perspectiveCamera.fov = 55;
    this.perspectiveCamera.updateProjectionMatrix();
    this.animator.transitionToTopDown(target, this.controls.target.clone().setY(0), {
      endFov: this.matchedPerspectiveFov(),
      startUp: DEFAULT_UP,
      endUp: TOP_DOWN_UP,
      durationMs: this.options.durationMs,
    });
    this.onChange?.(true);
  }

  disable(): void {
    if (!this.enabled) return;
    const startTarget = this.controls.target.clone();
    if (this.orthographicActive) {
      this.perspectiveCamera.position.copy(this.orthographicCamera.position);
      this.perspectiveCamera.up.copy(this.orthographicCamera.up);
      this.perspectiveCamera.fov = this.matchedPerspectiveFov();
      this.perspectiveCamera.updateProjectionMatrix();
      this.perspectiveCamera.lookAt(startTarget);
    }
    this.orthographicActive = false;
    this.enabled = false;
    this.controls.object = this.perspectiveCamera;
    this.controls.enableRotate = true;
    this.controls.screenSpacePanning = this.orbitScreenSpacePanning;
    this.animator.transitionToOrbit(this.options.orbitPosition, this.options.orbitTarget, {
      startFov: this.perspectiveCamera.fov,
      endFov: 55,
      startUp: this.perspectiveCamera.up.clone(),
      endUp: DEFAULT_UP,
      durationMs: this.options.durationMs,
    });
    this.onChange?.(false);
  }

  /** 同步、幂等；进入过渡中或刚被中断时也直接完成到正交取景态。 */
  frameTopDown(minX: number, maxX: number, minZ: number, maxZ: number): void {
    const wasEnabled = this.enabled;
    if (!this.enabled) this.enable();
    this.animator.interrupt();
    this.enabled = true;
    this.orthographicActive = true;
    this.frameRect = { minX, maxX, minZ, maxZ };
    this.configureOrthographic(this.frameRect, true);
    this.activateOrthographic();
    this.perspectiveCamera.fov = 55;
    this.perspectiveCamera.up.copy(DEFAULT_UP);
    this.perspectiveCamera.updateProjectionMatrix();
    if (!wasEnabled) this.onChange?.(true);
  }

  private activateOrthographic(): void {
    this.orthographicActive = true;
    this.controls.enabled = true;
    this.controls.object = this.orthographicCamera;
    this.controls.target.copy(this.orthographicCamera.position).setY(0);
    this.controls.enableRotate = false;
    this.controls.enablePan = true;
    this.controls.enableZoom = true;
    this.controls.screenSpacePanning = true;
    this.controls.minZoom = 0.2;
    this.controls.maxZoom = 12;
    this.controls.update();
    this.orthographicCamera.updateMatrixWorld(true);
  }

  private restorePerspectiveControls(): void {
    this.perspectiveCamera.fov = 55;
    this.perspectiveCamera.up.copy(DEFAULT_UP);
    this.perspectiveCamera.updateProjectionMatrix();
    this.controls.object = this.perspectiveCamera;
    this.controls.enableRotate = true;
    this.controls.screenSpacePanning = this.orbitScreenSpacePanning;
    this.controls.enabled = true;
  }

  private configureOrthographic(
    rect: { minX: number; maxX: number; minZ: number; maxZ: number },
    resetZoom: boolean,
  ): void {
    const width = Math.max(0.001, rect.maxX - rect.minX) * FRAME_PADDING;
    const depth = Math.max(0.001, rect.maxZ - rect.minZ) * FRAME_PADDING;
    const aspect = Math.max(0.001, this.perspectiveCamera.aspect);
    const viewHeight = Math.max(depth, width / aspect);
    const viewWidth = viewHeight * aspect;
    const camera = this.orthographicCamera;
    camera.left = -viewWidth / 2;
    camera.right = viewWidth / 2;
    camera.top = viewHeight / 2;
    camera.bottom = -viewHeight / 2;
    camera.near = 0.1;
    camera.far = 200;
    if (resetZoom) camera.zoom = 1;
    camera.position.set((rect.minX + rect.maxX) / 2, this.options.topDownHeight, (rect.minZ + rect.maxZ) / 2);
    camera.up.copy(TOP_DOWN_UP);
    camera.lookAt(camera.position.x, 0, camera.position.z);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    this.controls.target.set(camera.position.x, 0, camera.position.z);
  }

  private matchedPerspectiveFov(): number {
    const target = this.controls.target.clone().setY(0);
    const distance = Math.max(0.001, this.orthographicCamera.position.distanceTo(target));
    const viewHeight = (this.orthographicCamera.top - this.orthographicCamera.bottom) / this.orthographicCamera.zoom;
    return THREE.MathUtils.radToDeg(2 * Math.atan(viewHeight / (2 * distance)));
  }
}
