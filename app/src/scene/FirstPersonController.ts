import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import type { CollisionDetector } from './CollisionDetector.js';
import { PITCH_LIMIT, MAX_FRAME_ANGLE, MOUSE_SENSITIVITY } from './first-person-tuning.js';

const MOVE_SPEED = 2.0;
const EYE_HEIGHT = 1.7;

export interface MovementKeys {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
}

export class FirstPersonController {
  private controls: PointerLockControls;
  private collision: CollisionDetector;
  private domElement: HTMLCanvasElement;
  private keys: MovementKeys = { forward: false, backward: false, left: false, right: false };
  private direction = new THREE.Vector3();
  private _isLocked = false;
  private enabled = false;
  private onKeyDown: (e: KeyboardEvent) => void;
  private onKeyUp: (e: KeyboardEvent) => void;
  private onLockChange: () => void;
  private onMouseMove: (e: MouseEvent) => void;
  private onRenderRequested: (() => void) | null = null;

  private dragMode = false;
  private draggedObjectId: string | null = null;
  private dragRotation = 0;
  private onDragMoveCb: ((x: number, z: number) => void) | null = null;
  private onDragEndCb: ((x: number, z: number, rotation: number) => void) | null = null;
  private onWheelBound: ((e: WheelEvent) => void) | null = null;

  private yaw = 0;
  private pitch = 0;
  private accumX = 0;
  private accumY = 0;
  private lockTime = 0;
  private sensitivity = MOUSE_SENSITIVITY;

  // 移动端第一人称：触摸转向 + 摇杆移动（不依赖 pointer lock，iOS 可用）
  private touchLook = false;
  private lookTouchId: number | null = null;
  private lastTouch = { x: 0, y: 0 };
  private stick = { x: 0, y: 0 };
  private static readonly STICK_DEAD_ZONE = 0.22;

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLCanvasElement,
    collision: CollisionDetector
  ) {
    this.controls = new PointerLockControls(camera, domElement);
    this.controls.disconnect();
    this.domElement = domElement;
    this.collision = collision;

    this.onKeyDown = (e: KeyboardEvent) => this.handleKey(e, true);
    this.onKeyUp = (e: KeyboardEvent) => this.handleKey(e, false);
    this.onLockChange = () => {
      this._isLocked = document.pointerLockElement === this.domElement;
      if (this._isLocked) {
        this.lockTime = performance.now();
        this.accumX = 0;
        this.accumY = 0;
        this.syncFromCamera();
      }
    };
    this.onMouseMove = (e: MouseEvent) => {
      if (!this.enabled) return;
      if (document.pointerLockElement !== this.domElement) return;
      if (performance.now() - this.lockTime < 150) return;
      this.accumX += e.movementX || 0;
      this.accumY += e.movementY || 0;
      if (e.movementX || e.movementY) this.onRenderRequested?.();
    };

    document.addEventListener('pointerlockchange', this.onLockChange);
  }

  private handleKey(e: KeyboardEvent, pressed: boolean) {
    if (!this.enabled) return;
    switch (e.code) {
      case 'KeyW':
        this.keys.forward = pressed;
        this.onRenderRequested?.();
        break;
      case 'KeyS':
        this.keys.backward = pressed;
        this.onRenderRequested?.();
        break;
      case 'KeyA':
        this.keys.left = pressed;
        this.onRenderRequested?.();
        break;
      case 'KeyD':
        this.keys.right = pressed;
        this.onRenderRequested?.();
        break;
    }
  }

  enable() {
    this.enabled = true;
    this.controls.disconnect();
    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('mousemove', this.onDragMouseMove);
    if (this.touchLook) this.attachTouchLook();
  }

  private onDragMouseMove = (e: MouseEvent) => {
    if (!this.enabled || !this.dragMode) return;
    if (document.pointerLockElement !== this.domElement) return;
    const dx = e.movementX || 0;
    const dz = e.movementY || 0;
    this.onDragMoveCb?.(dx, dz);
    this.onRenderRequested?.();
  };

  disable() {
    this.enabled = false;
    this.keys = { forward: false, backward: false, left: false, right: false };
    this.accumX = 0;
    this.accumY = 0;
    this.stick = { x: 0, y: 0 };
    document.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('mousemove', this.onDragMouseMove);
    this.detachTouchLook();
    if (this.dragMode) this.exitDragMode();
    if (this._isLocked) {
      this.controls.unlock();
    }
  }

  requestLock() {
    this.domElement.requestPointerLock({ unadjustedMovement: true });
  }

  get isLocked(): boolean {
    return this._isLocked;
  }

  get isAnyKeyDown(): boolean {
    const dz = FirstPersonController.STICK_DEAD_ZONE;
    return this.keys.forward || this.keys.backward || this.keys.left || this.keys.right
      || this.stick.y <= -dz || this.stick.y >= dz || this.stick.x <= -dz || this.stick.x >= dz;
  }

  setSensitivity(v: number): void {
    this.sensitivity = v;
  }

  /**
   * 触摸主输入时开启画布拖拽转向。与鼠标 pointer-lock 路径互斥无关：
   * 两条路径都汇入 accumX/accumY → yaw/pitch → clamp 管线，平滑与 ±80°
   * 限制完全共用（铁律：不得移除 clamp 与平滑）。
   */
  setTouchLookEnabled(enabled: boolean): void {
    if (enabled === this.touchLook) return;
    this.touchLook = enabled;
    if (this.enabled) {
      if (enabled) this.attachTouchLook();
      else this.detachTouchLook();
    }
  }

  /** 虚拟摇杆输出（归一化 -1..1；死区在 update 里消费）。 */
  setStickVector(x: number, y: number): void {
    this.stick = { x, y };
    if (x !== 0 || y !== 0) this.onRenderRequested?.();
  }

  private attachTouchLook(): void {
    this.domElement.addEventListener('touchstart', this.onTouchStart, { passive: false });
    this.domElement.addEventListener('touchmove', this.onTouchMove, { passive: false });
    this.domElement.addEventListener('touchend', this.onTouchEnd);
    this.domElement.addEventListener('touchcancel', this.onTouchEnd);
  }

  private detachTouchLook(): void {
    this.domElement.removeEventListener('touchstart', this.onTouchStart);
    this.domElement.removeEventListener('touchmove', this.onTouchMove);
    this.domElement.removeEventListener('touchend', this.onTouchEnd);
    this.domElement.removeEventListener('touchcancel', this.onTouchEnd);
    this.lookTouchId = null;
  }

  private onTouchStart = (e: TouchEvent) => {
    if (!this.enabled || this.lookTouchId !== null) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    this.lookTouchId = touch.identifier;
    this.lastTouch = { x: touch.clientX, y: touch.clientY };
  };

  private onTouchMove = (e: TouchEvent) => {
    if (!this.enabled || this.lookTouchId === null) return;
    for (const touch of Array.from(e.changedTouches)) {
      if (touch.identifier !== this.lookTouchId) continue;
      this.accumX += touch.clientX - this.lastTouch.x;
      this.accumY += touch.clientY - this.lastTouch.y;
      this.lastTouch = { x: touch.clientX, y: touch.clientY };
      if (e.cancelable) e.preventDefault();
      this.onRenderRequested?.();
    }
  };

  private onTouchEnd = (e: TouchEvent) => {
    for (const touch of Array.from(e.changedTouches)) {
      if (touch.identifier === this.lookTouchId) this.lookTouchId = null;
    }
  };

  setOnRenderRequested(cb: () => void): void {
    this.onRenderRequested = cb;
  }

  getSensitivity(): number {
    return this.sensitivity;
  }

  setDragHandlers(handlers: {
    onMove: (x: number, z: number) => void;
    onEnd: (x: number, z: number, rotation: number) => void;
  }): void {
    this.onDragMoveCb = handlers.onMove;
    this.onDragEndCb = handlers.onEnd;
  }

  enterDragMode(objectId: string, rotation: number = 0): void {
    this.dragMode = true;
    this.draggedObjectId = objectId;
    this.dragRotation = rotation;

    this.onWheelBound = (e: WheelEvent) => {
      if (!this.dragMode) return;
      this.dragRotation += e.deltaY > 0 ? 15 : -15;
      this.dragRotation = ((this.dragRotation % 360) + 360) % 360;
      this.onDragMoveCb?.(0, 0);
      this.onRenderRequested?.();
    };
    document.addEventListener('wheel', this.onWheelBound, { passive: true });
  }

  exitDragMode(): void {
    this.dragMode = false;
    if (this.onWheelBound) {
      document.removeEventListener('wheel', this.onWheelBound);
      this.onWheelBound = null;
    }
    this.draggedObjectId = null;
  }

  isDragMode(): boolean { return this.dragMode; }

  getDragRotation(): number { return this.dragRotation; }
  getDraggedObjectId(): string | null { return this.draggedObjectId; }

  syncFromCamera(): void {
    const camera = this.controls.getObject() as unknown as THREE.PerspectiveCamera;
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    euler.setFromQuaternion(camera.quaternion, 'YXZ');
    this.yaw = Number.isFinite(euler.y) ? euler.y : 0;
    this.pitch = Number.isFinite(euler.x)
      ? Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, euler.x))
      : 0;
    this.accumX = 0;
    this.accumY = 0;
  }

  update(dt: number): boolean {
    if (!this.enabled) return false;

    if (!Number.isFinite(this.yaw)) this.yaw = 0;
    if (!Number.isFinite(this.pitch)) this.pitch = 0;

    const rawX = this.accumX;
    const rawY = this.accumY;
    this.accumX = 0;
    this.accumY = 0;

    const soft = MAX_FRAME_ANGLE;
    const effX = Math.sign(rawX) * soft * Math.tanh(Math.abs(rawX) * this.sensitivity / soft);
    const effY = Math.sign(rawY) * soft * Math.tanh(Math.abs(rawY) * this.sensitivity / soft);

    this.yaw -= effX;
    this.pitch -= effY;
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch));

    const camera = this.controls.getObject() as unknown as THREE.PerspectiveCamera;

    const euler = new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(euler);

    this.direction.set(0, 0, 0);

    // WASD 与虚拟摇杆共用同一移动方向（摇杆死区外视为按下）
    const dz = FirstPersonController.STICK_DEAD_ZONE;
    if (this.keys.forward || this.stick.y <= -dz) this.direction.z -= 1;
    if (this.keys.backward || this.stick.y >= dz) this.direction.z += 1;
    if (this.keys.left || this.stick.x <= -dz) this.direction.x -= 1;
    if (this.keys.right || this.stick.x >= dz) this.direction.x += 1;

    if (this.direction.lengthSq() === 0) return rawX !== 0 || rawY !== 0;

    this.direction.normalize();

    const forward = new THREE.Vector3(0, 0, -1);
    forward.applyQuaternion(camera.quaternion);
    forward.y = 0;
    forward.normalize();

    const right = new THREE.Vector3(1, 0, 0);
    right.applyQuaternion(camera.quaternion);
    right.y = 0;
    right.normalize();

    const moveX = (forward.x * (-this.direction.z) + right.x * this.direction.x) * MOVE_SPEED * dt;
    const moveZ = (forward.z * (-this.direction.z) + right.z * this.direction.x) * MOVE_SPEED * dt;

    const from = { x: camera.position.x, y: camera.position.y, z: camera.position.z };
    const desired = { x: camera.position.x + moveX, y: EYE_HEIGHT, z: camera.position.z + moveZ };

    const corrected = this.collision.tryMove(from, desired);
    camera.position.set(corrected.x, corrected.y, corrected.z);
    return true;
  }

  dispose() {
    this.disable();
    document.removeEventListener('pointerlockchange', this.onLockChange);
  }
}
