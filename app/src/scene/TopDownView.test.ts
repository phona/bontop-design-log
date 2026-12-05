import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CameraAnimator } from './CameraAnimator';
import { TopDownView } from './TopDownView';

function makeControls(camera: THREE.Camera): OrbitControls {
  return {
    object: camera,
    target: new THREE.Vector3(7.4, 0, 3.65),
    enabled: true,
    enableDamping: true,
    dampingFactor: 0.08,
    enableRotate: true,
    enablePan: true,
    enableZoom: true,
    screenSpacePanning: true,
    minZoom: 0,
    maxZoom: Number.POSITIVE_INFINITY,
    minDistance: 1,
    maxDistance: 60,
    maxPolarAngle: Math.PI / 2 - 0.05,
    update: vi.fn(),
  } as unknown as OrbitControls;
}

function makeView() {
  const perspective = new THREE.PerspectiveCamera(55, 1.6, 0.1, 200);
  perspective.position.set(7.4, 14, 19.2);
  const orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  const controls = makeControls(perspective);
  const animator = new CameraAnimator(perspective, controls);
  const view = new TopDownView(animator, perspective, orthographic, controls, {
    bounds: { minX: 0, maxX: 16, minZ: -2, maxZ: 12 },
    orbitPosition: new THREE.Vector3(7.4, 14, 19.2),
    orbitTarget: new THREE.Vector3(7.4, 0, 3.65),
    durationMs: 400,
  });
  return { perspective, orthographic, controls, animator, view };
}

describe('TopDownView orthographic plan camera', () => {
  it('finishes entry on an orthographic camera and restores perspective FOV/up on exit', () => {
    const { perspective, orthographic, controls, animator, view } = makeView();

    view.enable();
    expect(view.activeCamera).toBe(perspective);
    animator.update(400);

    expect(view.isEnabled()).toBe(true);
    expect(view.activeCamera).toBe(orthographic);
    expect(orthographic.isOrthographicCamera).toBe(true);
    expect(controls.object).toBe(orthographic);
    expect(controls.enableRotate).toBe(false);
    expect(controls.enabled).toBe(true);

    view.disable();
    animator.update(400);

    expect(view.isEnabled()).toBe(false);
    expect(view.activeCamera).toBe(perspective);
    expect(perspective.fov).toBe(55);
    expect(perspective.up.toArray()).toEqual([0, 1, 0]);
    expect(controls.object).toBe(perspective);
    expect(controls.enableRotate).toBe(true);
  });

  it('projects equal-height probes to the same NDC in orthographic mode', () => {
    const { orthographic, view } = makeView();
    view.frameTopDown(7, 13.6, 1.2, 9.9);
    orthographic.updateMatrixWorld(true);

    for (const [x, z] of [[10.37, 5.56], [7.3, 1.5], [13.4, 9.6], [0.2, 0.2]]) {
      const low = new THREE.Vector3(x, 0, z).project(orthographic);
      const high = new THREE.Vector3(x, 2.8, z).project(orthographic);
      expect(Math.abs(low.x - high.x)).toBeLessThanOrEqual(1e-6);
      expect(Math.abs(low.y - high.y)).toBeLessThanOrEqual(1e-6);
    }
  });

  it('frames and centers all rectangle corners, including during an interrupted transition', () => {
    const { perspective, orthographic, animator, view } = makeView();
    view.enable();
    animator.update(120);
    animator.interrupt();
    const interruptedPosition = perspective.position.clone();

    view.frameTopDown(7, 13.6, 1.2, 9.9);
    orthographic.updateMatrixWorld(true);

    expect(view.isOrthographicActive()).toBe(true);
    expect(perspective.position.distanceTo(interruptedPosition)).toBeLessThan(1e-9);
    for (const [x, z] of [[7, 1.2], [13.6, 1.2], [7, 9.9], [13.6, 9.9]]) {
      const ndc = new THREE.Vector3(x, 0, z).project(orthographic);
      expect(Math.abs(ndc.x)).toBeLessThan(1);
      expect(Math.abs(ndc.y)).toBeLessThan(1);
    }
    const center = new THREE.Vector3(10.3, 0, 5.55).project(orthographic);
    expect(Math.abs(center.x)).toBeLessThan(1e-9);
    expect(Math.abs(center.y)).toBeLessThan(1e-9);
  });

  it('interrupt keeps the current position and chooses the transition endpoint FOV', () => {
    const { perspective, animator, view } = makeView();
    view.enable();
    animator.update(120);
    const position = perspective.position.clone();
    const narrowFov = perspective.fov;

    animator.interrupt();

    expect(perspective.position.distanceTo(position)).toBeLessThan(1e-9);
    expect(perspective.fov).toBe(55);
    expect(perspective.fov).toBeGreaterThan(narrowFov);
    expect(view.activeCamera).toBe(perspective);

    view.frameTopDown(0, 16, -2, 12);
    expect((view.activeCamera as THREE.OrthographicCamera).isOrthographicCamera).toBe(true);
  });

  it('matches the current orthographic zoom when starting the exit transition', () => {
    const { perspective, orthographic, animator, view } = makeView();
    view.frameTopDown(0, 16, -2, 12);
    orthographic.zoom = 2;
    orthographic.updateProjectionMatrix();

    view.disable();
    expect(perspective.fov).toBeLessThan(55);
    animator.update(400);
    expect(perspective.fov).toBe(55);
  });

  it('keeps orthographic zoom available while rotation stays disabled', () => {
    const { orthographic, controls, view } = makeView();
    view.frameTopDown(0, 16, -2, 12);
    orthographic.zoom = 2.5;
    orthographic.updateProjectionMatrix();

    expect(controls.enableZoom).toBe(true);
    expect(controls.enablePan).toBe(true);
    expect(controls.enableRotate).toBe(false);
    expect(orthographic.zoom).toBe(2.5);
  });
});
