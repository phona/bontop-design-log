import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type CameraMode = 'orbit' | 'first-person' | 'top-down';

const DEFAULT_DURATION = 0.5;

interface ProjectionTransition {
  startFov: number;
  endFov: number;
  startUp: THREE.Vector3;
  endUp: THREE.Vector3;
}

/**
 * 透视相机的位移动画管线。俯视切换在透视段额外插值 FOV/up，
 * 完成时由 TopDownView 切换到同取景的正交相机；正交相机本身不做位移动画。
 */
export class CameraAnimator {
  private camera: THREE.PerspectiveCamera;
  private controls?: OrbitControls;
  private startPos: THREE.Vector3 | null = null;
  private endPos: THREE.Vector3 | null = null;
  private startTarget: THREE.Vector3 | null = null;
  private endTarget: THREE.Vector3 | null = null;
  private projection: ProjectionTransition | null = null;
  private elapsed = 0;
  private duration = 0;
  private animating = false;
  private mode: CameraMode = 'orbit';
  private onComplete?: (mode: CameraMode) => void;
  private readonly completeListeners = new Set<(mode: CameraMode) => void>();
  private readonly interruptListeners = new Set<(mode: CameraMode) => void>();

  constructor(camera: THREE.PerspectiveCamera, controls?: OrbitControls) {
    this.camera = camera;
    this.controls = controls;
  }

  get currentMode(): CameraMode {
    return this.mode;
  }

  setOnComplete(cb: (mode: CameraMode) => void) {
    this.onComplete = cb;
  }

  /** TopDownView 与 HouseScene 也要响应完成/中断；不能覆盖 App 的单一回调。 */
  addOnComplete(cb: (mode: CameraMode) => void): () => void {
    this.completeListeners.add(cb);
    return () => this.completeListeners.delete(cb);
  }

  addOnInterrupt(cb: (mode: CameraMode) => void): () => void {
    this.interruptListeners.add(cb);
    return () => this.interruptListeners.delete(cb);
  }

  animateTo(position: THREE.Vector3, target: THREE.Vector3, durationMs: number): void {
    this.begin(position, target, durationMs, this.mode);
  }

  transitionToFirstPerson(fpPosition: THREE.Vector3, fpDirection: THREE.Vector3) {
    this.begin(
      fpPosition,
      fpPosition.clone().add(fpDirection),
      DEFAULT_DURATION * 1000,
      'first-person',
    );
  }

  transitionToOrbit(
    orbitPosition: THREE.Vector3,
    orbitTarget: THREE.Vector3,
    options: { startFov?: number; endFov?: number; startUp?: THREE.Vector3; endUp?: THREE.Vector3; durationMs?: number } = {},
  ) {
    this.begin(
      orbitPosition,
      orbitTarget,
      options.durationMs ?? DEFAULT_DURATION * 1000,
      'orbit',
      options,
    );
  }

  transitionToTopDown(
    topDownPosition: THREE.Vector3,
    topDownTarget: THREE.Vector3,
    options: { endFov?: number; startUp?: THREE.Vector3; endUp?: THREE.Vector3; durationMs?: number } = {},
  ) {
    this.begin(
      topDownPosition,
      topDownTarget,
      options.durationMs ?? DEFAULT_DURATION * 1000,
      'top-down',
      { startFov: this.camera.fov, ...options },
    );
  }

  private begin(
    position: THREE.Vector3,
    target: THREE.Vector3,
    durationMs: number,
    mode: CameraMode,
    options: { startFov?: number; endFov?: number; startUp?: THREE.Vector3; endUp?: THREE.Vector3 } = {},
  ): void {
    this.startPos = this.camera.position.clone();
    this.endPos = position.clone();
    this.startTarget = this.controls?.target.clone() ?? new THREE.Vector3(0, 0, 0);
    this.endTarget = target.clone();
    this.projection = options.startFov !== undefined || options.endFov !== undefined
      ? {
          startFov: options.startFov ?? this.camera.fov,
          endFov: options.endFov ?? this.camera.fov,
          startUp: options.startUp?.clone() ?? this.camera.up.clone(),
          endUp: options.endUp?.clone() ?? this.camera.up.clone(),
        }
      : null;
    this.elapsed = 0;
    this.duration = Math.max(1, durationMs);
    this.animating = true;
    this.mode = mode;
  }

  update(deltaTime: number): void {
    if (!this.animating || !this.startPos || !this.endPos || !this.startTarget || !this.endTarget) {
      return;
    }

    this.elapsed += deltaTime;
    const progress = Math.min(this.elapsed / this.duration, 1);

    const eased = progress < 0.5
      ? 2 * progress * progress
      : 1 - Math.pow(-2 * progress + 2, 2) / 2;

    this.camera.position.lerpVectors(this.startPos, this.endPos, eased);

    const currentTarget = new THREE.Vector3().lerpVectors(this.startTarget, this.endTarget, eased);
    this.camera.lookAt(currentTarget);

    if (this.projection) {
      this.camera.fov = THREE.MathUtils.lerp(this.projection.startFov, this.projection.endFov, eased);
      this.camera.up.lerpVectors(this.projection.startUp, this.projection.endUp, eased).normalize();
      this.camera.updateProjectionMatrix();
    }

    if (progress >= 1) {
      this.animating = false;
      this.camera.position.copy(this.endPos);
      this.camera.lookAt(this.endTarget);
      if (this.projection) {
        this.camera.fov = this.projection.endFov;
        this.camera.up.copy(this.projection.endUp);
        this.camera.updateProjectionMatrix();
      }
      if (this.controls) {
        this.controls.target.copy(this.endTarget);
      }
      const completedMode = this.mode;
      for (const listener of this.completeListeners) listener(completedMode);
      this.onComplete?.(completedMode);
    }
  }

  interrupt(): void {
    if (!this.animating) return;
    this.animating = false;
    // 中断不跳位置，但投影必须回到本次过渡的端点，不能留下“超远 + 超窄 FOV”。
    // 进入俯视选起点 55°；退出俯视选终点 55°。up 留在当前位置对应的插值姿态。
    if (this.projection) {
      this.camera.fov = this.mode === 'top-down' ? this.projection.startFov : this.projection.endFov;
      this.camera.updateProjectionMatrix();
    }
    if (this.controls) {
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      this.controls.target.copy(this.camera.position).add(dir.multiplyScalar(5));
    }
    const interruptedMode = this.mode;
    for (const listener of this.interruptListeners) listener(interruptedMode);
    // 保留 App 既有的模式 UI 回调；TopDownView 只听 completeListeners，不会把中断误判成完成。
    this.onComplete?.(interruptedMode);
  }

  isAnimating(): boolean {
    return this.animating;
  }
}
