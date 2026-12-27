import { describe, it, expect, vi, afterAll } from 'vitest';

// ResizeObserver shim 已挪至 vitest 全局 setupFiles（app/test-setup.ts，issue #69）：
// jsdom 不提供该 API，HouseScene 构造时会 new ResizeObserver，本文件全部用例都依赖它。

vi.mock('three', async (importOriginal: any) => {
  const __three = await importOriginal();
  class MockObject3D {
    name = '';
    userData: Record<string, unknown> = {};
    children: MockObject3D[] = [];
    parent: MockObject3D | null = null;
    material = new MockMaterial();
    position = { x: 0, y: 0, z: 0, set: function(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; }, copy: function(v: any) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }, clone: function() { return { x: this.x, y: this.y, z: this.z, set: function(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; }, copy: function(v: any) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }, clone: function() { return this; } }; } };
    rotation = { x: 0, y: 0, z: 0 };
    scale = { x: 1, y: 1, z: 1, set: function(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; } };
    castShadow = false;
    receiveShadow = false;
    visible = true;
    layers = { mask: 0, set() {}, enable() {} };
    add(child: MockObject3D) { child.parent = this; this.children.push(child); }
    remove(child: MockObject3D) { const i = this.children.indexOf(child); if (i >= 0) { this.children.splice(i, 1); child.parent = null; } return child; }
    traverse(cb: (obj: MockObject3D) => void) { cb(this); this.children.forEach(c => c.traverse(cb)); }
    getObjectByName(name: string): MockObject3D | undefined {
      if (this.name === name) return this;
      for (const child of this.children) {
        const found = child.getObjectByName(name);
        if (found) return found;
      }
      return undefined;
    }
    rotateX(x: number) { this.rotation.x += x; }
    rotateY(y: number) { this.rotation.y += y; }
    rotateZ(z: number) { this.rotation.z += z; }
    getWorldPosition(t: any) { t.x = this.position.x; t.y = this.position.y; t.z = this.position.z; return t; }
    // Box3.setFromObject() 会先更新世界矩阵，再用地 fixture 的几何包围盒判断厚件。
    // 真实 Object3D 的这个方法不能只做空桩，否则矩阵仍是 undefined。
    matrixWorld = new __three.Matrix4();
    updateWorldMatrix(updateParents = false, updateChildren = false) {
      const parent = this.parent as MockObject3D | null;
      if (updateParents && parent) parent.updateWorldMatrix(true, false);
      const quaternion = new __three.Quaternion().setFromEuler(
        new __three.Euler(this.rotation.x, this.rotation.y, this.rotation.z),
      );
      this.matrixWorld.compose(
        new __three.Vector3(this.position.x, this.position.y, this.position.z),
        quaternion,
        new __three.Vector3(this.scale.x, this.scale.y, this.scale.z),
      );
      if (parent?.matrixWorld) this.matrixWorld.premultiply(parent.matrixWorld);
      if (updateChildren) this.children.forEach((child) => child.updateWorldMatrix(false, true));
    }
  }

  class MockMaterial {
    color = { set() { return this; } };
    // emissive 带 r/g/b + set/copy/clone，对齐真 three.Color（2026-11-04 issue #66：
    // 高亮改走 emissive.copy(new Color(0xffaa00))，原桩缺 copy/r/g/b 会让默认材质的
    // highlightObject 直接抛 TypeError、holdsPen 颜色比较恒 false）。
    emissive = {
      r: 0, g: 0, b: 0,
      set(r: number, g?: number, b?: number) { this.r = r; this.g = g ?? 0; this.b = b ?? 0; return this; },
      copy(c: { r: number; g: number; b: number }) { if (c) { this.r = c.r; this.g = c.g; this.b = c.b; } return this; },
      clone() { return { r: this.r, g: this.g, b: this.b, set() { return this; }, copy() { return this; } }; },
    };
    emissiveIntensity = 0;
    roughness = 0;
    metalness = 0;
    side = 0;
    transparent = false;
    opacity = 1;
    visible = true;
    clippingPlanes: unknown = null;
    clipShadows = false;
    depthTest = true;
    depthWrite = true;
    needsUpdate = false;
    toneMapped = true;
    map: unknown = null;
    clone() { return new (this.constructor as any)(); }
    set() { return this; }
    copy() { return this; }
    dispose() {}
  }

  return { ...__three,
    Scene: class extends MockObject3D { background: unknown = null; },
    Group: class extends MockObject3D {},
    Mesh: class extends MockObject3D { material = new MockMaterial(); geometry: any = {}; constructor(geometry?: any, material?: any) { super(); if (geometry) this.geometry = geometry; if (material) this.material = material; } },
    Object3D: MockObject3D,
    // 合批渲染 mock（highlightPoints 用）：isBatchedMesh + batchUserData（instanceId→userData）
    // + setColorAt/getColorAt（three BatchedMesh 的逐实例着色 API）。颜色纹理按 three r166
    // 如实复现**懒初始化**：构造时 _colorsTexture 为 null，setColorAt 首次调用才建（全 1
    // 白色填充），getColorAt 无 null 保护直接读 .image.data——从未着色的真实批次上读原色
    // 必抛 TypeError（P0-1 回归：highlightPoints 必须兜住，否则一个实例都亮不起来）。
    BatchedMesh: class extends MockObject3D {
      isBatchedMesh = true;
      userData: Record<string, unknown> = {};
      colorLog = new Map<number, {r: number; g: number; b: number}>();
      colorsTexture: {image: {data: Float32Array}} | null = null;
      setColorAt(id: number, color: {r: number; g: number; b: number}) {
        if (!this.colorsTexture) this.colorsTexture = {image: {data: new Float32Array(64).fill(1)}};
        this.colorLog.set(id, {r: color.r, g: color.g, b: color.b});
      }
      getColorAt(id: number, color: {r: number; g: number; b: number}) {
        if (!this.colorsTexture) throw new TypeError("Cannot read properties of null (reading 'image')");
        const found = this.colorLog.get(id);
        if (found) { color.r = found.r; color.g = found.g; color.b = found.b; }
        return color;
      }
    },
    Sprite: class extends MockObject3D {},
    PerspectiveCamera: __three.PerspectiveCamera,
    OrthographicCamera: __three.OrthographicCamera,
    Line: class extends MockObject3D {
      material: any;
      geometry: any;
      constructor(geometry?: any, material?: any) { super(); this.geometry = geometry; this.material = material; }
    },
    AmbientLight: class extends MockObject3D {},
    DirectionalLight: class extends MockObject3D { shadow = { mapSize: { width: 0, height: 0 } }; castShadow = false; },
    GridHelper: class extends MockObject3D {},
    Raycaster: class { setFromCamera() {} intersectObjects() { return []; } },
    Vector2: class { x = 0; y = 0; },
    Vector3: class {
      x = 0; y = 0; z = 0;
      constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
      set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; }
      copy(v: any) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
      clone() { return new (this.constructor as any)(this.x, this.y, this.z); }
      add(v: any) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
      addVectors(a: any, b: any) { this.x = a.x + b.x; this.y = a.y + b.y; this.z = a.z + b.z; return this; }
      lerpVectors(a: any, b: any, t: number) { this.x = a.x + (b.x - a.x) * t; this.y = a.y + (b.y - a.y) * t; this.z = a.z + (b.z - a.z) * t; return this; }
      normalize() { const length = Math.hypot(this.x, this.y, this.z) || 1; this.x /= length; this.y /= length; this.z /= length; return this; }
      negate() { this.x = -this.x; this.y = -this.y; this.z = -this.z; return this; }
      distanceTo(v: any) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
      multiplyScalar(s: number) { this.x *= s; this.y *= s; this.z *= s; return this; }
      setFromMatrixPosition(m: any) { const e = m.elements; this.x = e[12]; this.y = e[13]; this.z = e[14]; return this; }
    },
    // 带 r/g/b 的 Color（原桩无字段，highlightObjects/highlightPoints 的颜色断言不可用）；
    // set/copy/clone 保持可供 spy。hex 形态只服务 0xffaa00 这类高亮色。
    Color: class {
      r = 0; g = 0; b = 0;
      constructor(r?: number, g?: number, b?: number) {
        if (r === undefined) return;
        if (g === undefined && b === undefined && Number.isInteger(r)) {
          this.r = ((r >> 16) & 255) / 255;
          this.g = ((r >> 8) & 255) / 255;
          this.b = (r & 255) / 255;
          return;
        }
        this.r = r; this.g = g ?? 0; this.b = b ?? 0;
      }
      set(r: number, g?: number, b?: number) { this.r = r; this.g = g ?? 0; this.b = b ?? 0; return this; }
      copy(c: any) { if (c) { this.r = c.r; this.g = c.g; this.b = c.b; } return this; }
      clone() { const c = new (this.constructor as any)(this.r, this.g, this.b); return c; }
    },
    PlaneGeometry: class {
      parameters: { width: number; height: number };
      constructor(width = 1, height = 1) { this.parameters = { width, height }; }
      rotateX() {}
      applyQuaternion() {}
      getAttribute() {
        return { count: 0, getX: () => 0, getY: () => 0, setXY() {}, needsUpdate: false };
      }
      dispose() {}
    },
    // BoxGeometry 必须保留真实 BufferGeometry：EdgesGeometry 与 Box3 都会读取其 index/position。
    CanvasTexture: class {},
    MeshStandardMaterial: MockMaterial,
    MeshBasicMaterial: MockMaterial,
    MeshPhysicalMaterial: MockMaterial,
    SpriteMaterial: MockMaterial,
    DoubleSide: 2,
    WebGLRenderer: class { domElement = {}; shadowMap = { enabled: false }; localClippingEnabled = false; setSize() {} setPixelRatio() {} getPixelRatio() { return 1; } render = vi.fn(); dispose() {} },
  };
});

vi.mock('three/examples/jsm/controls/OrbitControls.js', () => {
  class Target {
    x = 0; y = 0; z = 0;
    set(x: number, y: number, z: number) { this.x = x; this.y = y; this.z = z; return this; }
    setY(y: number) { this.y = y; return this; }
    copy(v: any) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    clone() { return new Target().copy(this); }
    add(v: any) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  }
  return {
    OrbitControls: class {
      object: any;
      target = new Target();
      enabled = true;
      enableDamping = true;
      dampingFactor = 0.08;
      enableRotate = true;
      enablePan = true;
      enableZoom = true;
      screenSpacePanning = true;
      minZoom = 0;
      maxZoom = Number.POSITIVE_INFINITY;
      maxPolarAngle = 0;
      minDistance = 1;
      maxDistance = 60;
      updateResult = false;
      private listeners: Record<string, Array<() => void>> = {};
      constructor(camera: any) { this.object = camera; }
      update() { return this.updateResult; }
      dispose() {}
      addEventListener(type: string, cb: () => void) { (this.listeners[type] ??= []).push(cb); }
      removeEventListener(type: string, cb: () => void) { this.listeners[type] = (this.listeners[type] ?? []).filter((fn) => fn !== cb); }
      dispatch(type: string) { for (const cb of this.listeners[type] ?? []) cb(); }
    },
  };
});

vi.mock('../topics/TopicRegistry.js', () => ({
  TopicRegistry: class {
    constructor() {}
    get() { return undefined; }
    list() { return []; }
    register() {}
  },
}));

vi.mock('../render/EnvironmentManager.js', () => ({
  EnvironmentManager: class {
    setup() {}
    setTimeOfDay() {}
    toggleIBL() {}
    setSunlightEnabled() {}
    requestShadowUpdate() {}
    dispose() {}
    getLightingState() { return { hour: 12, azimuth: 180, elevation: 60, iblEnabled: false }; }
  },
}));

vi.mock('../render/post/RenderPostPipeline.js', () => ({
  RenderPostPipeline: class {
    static instances: Array<{ render: ReturnType<typeof vi.fn>; setCamera: ReturnType<typeof vi.fn>; setAoEnabled: ReturnType<typeof vi.fn>; setSize: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }> = [];
    render = vi.fn();
    setCamera = vi.fn();
    setAoEnabled = vi.fn();
    setSize = vi.fn();
    dispose = vi.fn();
    constructor() { (this.constructor as unknown as { instances: unknown[] }).instances.push(this); }
  },
}));

const mockWindow = {
  innerWidth: 800,
  innerHeight: 600,
  devicePixelRatio: 1,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
};

vi.stubGlobal('window', mockWindow);

import { HouseScene, GLASS_THICKNESS, PLAN_CUT_HEIGHT_Y } from '../render/HouseScene';
import { RenderPostPipeline } from '../render/post/RenderPostPipeline.js';
import { expectedVisibleCurtainNodes } from '@shared/curtain-projection';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';

/**
 * 涂漆审计（HouseScene.inspectPaintRegions）的墙长/墙高数据源在「涂装范围扩展」一轮里换了：
 * 过去从 wall mesh 的 geometry.parameters.width/height 反推，现在改为读
 * this.wallSegmentIndex（= SceneBuilder index.wallSegments）与 this.rooms
 * （app/src/render/HouseScene.ts:1099-1102）。
 * 于是下面这些 Object.create(HouseScene.prototype) 的 mock 场景只给 exportRoot 就不够了——
 * wallSegmentIndex 为 undefined 时 `for (const [id, segments] of this.wallSegmentIndex)`
 * 直接抛 "not iterable"，this.rooms 为 undefined 时 Math.max(...Object.values(undefined)) 也炸。
 * 补齐用的几何一律现读 config/layout/model-geometry.yaml（真实顶点/墙/房高），不在测试里手编。
 */
const modelGeometry = load(readFileSync('../config/layout/model-geometry.yaml', 'utf8')) as {
  vertices: Array<{ id: string; x: number; z: number }>;
  walls: Array<{ id: string; from: string; to: string; height: number }>;
  rooms: Array<{ id: string; name: string; height: number }>;
};
const vertexById = new Map(modelGeometry.vertices.map((vertex) => [vertex.id, vertex]));
/** 与 SceneBuilder index.wallSegments 同构：model-geometry 的墙均为单段直线，取 from→to 端点。 */
const realWallSegments = new Map<string, Array<{ x1: number; z1: number; x2: number; z2: number }>>();
for (const wall of modelGeometry.walls) {
  const from = vertexById.get(wall.from);
  const to = vertexById.get(wall.to);
  if (!from || !to) continue;
  realWallSegments.set(wall.id, [{ x1: from.x, z1: from.z, x2: to.x, z2: to.z }]);
}
/** HouseScene.rooms 的同构 mock：墙高上限只读 room.height（涂装到顶，取全场最高房高）。 */
const realRooms = Object.fromEntries(
  modelGeometry.rooms.map((room) => [room.id, { id: room.id, name: room.name, height: room.height }]),
);

/**
 * 页面常驻内容根。HouseScene 不再暴露 export 专用 getter——测试直接从场景图取
 * 这个子树；它是默认渲染与平面图截图的内容源（viewOnlyRoot 仅浏览时叠加）。
 */
function contentRoot(scene: HouseScene): any {
  const root = scene.getScene().children.find((child: any) => child.name === 'HOUSE_EXPORT');
  if (!root) throw new Error('HOUSE_EXPORT root missing');
  return root;
}

describe('HouseScene', () => {
  it('wires window glass to the BrowserSceneMaterials registered fast path', () => {
    expect(readFileSync('src/render/HouseScene.ts', 'utf8')).toContain('windowGlass: () => this.materials.makeWindowGlassMaterial()');
  });

  it('cuts only architectural shells, fills wall caps, hides high presentation objects, and restores every snapshot', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.exportRoot = new THREE.Group();
    scene.viewOnlyRoot = new THREE.Group();
    scene.scene = new THREE.Scene();
    scene.scene.add(scene.exportRoot);
    scene.scene.add(scene.viewOnlyRoot);
    scene.planCutRoot = new THREE.Group();
    scene.viewOnlyRoot.add(scene.planCutRoot);
    scene.planCutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), PLAN_CUT_HEIGHT_Y);
    scene.planCutActive = false;
    scene.planCutMeshes = [];
    scene.planCutMeshMaterials = new Map();
    scene.planCutMaterialSnapshots = new Map();
    scene.planCutHiddenObjects = new Map();
    scene.planCutHvacUnits = new Map();
    scene.planCutHvacHidden = new Set();
    scene.planCutCameraLayers = new Map();
    scene.planCutFillMaterials = [];
    scene.hvacRenderer = { isCoordinationVisible: () => false };
    scene.mepOverviewState = undefined;
    scene.renderer = { localClippingEnabled: false };
    scene.camera = new THREE.PerspectiveCamera();
    scene.topDownCamera = new THREE.OrthographicCamera();
    scene.topDownView = { isEnabled: () => true };
    scene.requestRender = vi.fn();
    scene.auditSceneElements = [
      { type: 'wall', id: 'w_shear', x1: 0, z1: 0, x2: 2, z2: 0, structure: 'shear', openings: [] },
      { type: 'wall', id: 'w_normal', x1: 0, z1: 1, x2: 2, z2: 1, openings: [] },
    ];

    const shear = new THREE.Mesh(new THREE.BoxGeometry(2, 2.8, 0.12), new THREE.MeshStandardMaterial());
    (shear as any).isMesh = true;
    shear.position.set(1, 1.4, 0);
    shear.userData = { type: 'wall', objectId: 'w_shear:0', wallType: 'interior' };
    const normal = new THREE.Mesh(new THREE.BoxGeometry(2, 2.8, 0.12), new THREE.MeshStandardMaterial());
    (normal as any).isMesh = true;
    normal.position.set(1, 1.4, 1);
    normal.userData = { type: 'wall', objectId: 'w_normal:0', wallType: 'interior' };
    const light = new THREE.Group();
    light.userData = { type: 'lighting_fixture', fixtureType: 'dome' };
    scene.scene.add(light);
    const ceilingSolid = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), new THREE.MeshStandardMaterial());
    (ceilingSolid as any).isMesh = true;
    ceilingSolid.position.y = 2.6;
    ceilingSolid.userData = { type: 'ceiling_zone_solid' };
    const inspection = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.01), new THREE.MeshStandardMaterial());
    (inspection as any).isMesh = true;
    inspection.visible = false;
    inspection.userData = { type: 'wall_region', inspectionLayer: 'wall-tile' };
    const inspectionPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 9)];
    (inspection.material as any).clippingPlanes = inspectionPlanes;
    const platform = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 1), new THREE.MeshStandardMaterial());
    (platform as any).isMesh = true;
    platform.userData = { type: 'platform' };
    for (const object of [shear, normal, ceilingSolid, inspection, platform]) scene.exportRoot.add(object);

    scene.applyPlanCut();
    scene.applyPlanCut();

    expect(shear.material.clippingPlanes).toEqual([scene.planCutPlane]);
    expect(shear.material.clipShadows).toBe(true);
    expect(normal.material.clippingPlanes).toEqual([scene.planCutPlane]);
    expect(light.visible).toBe(false);
    expect(ceilingSolid.visible).toBe(false);
    expect(inspection.visible).toBe(false);
    expect(inspection.material.clippingPlanes).toBe(inspectionPlanes);
    expect(inspection.material.clipShadows).toBe(false);
    expect(platform.visible).toBe(true);
    expect(platform.material.clippingPlanes).toBeNull();
    const caps = scene.planCutRoot.children.filter((child: any) => child.userData.type === 'plan_cut_fill');
    expect(caps).toHaveLength(2);
    expect(caps.map((cap: any) => cap.userData.fillKind).sort()).toEqual(['shear', 'wall']);
    expect(caps.every((cap: any) => Math.abs(cap.position.y - (PLAN_CUT_HEIGHT_Y + 0.002)) < 1e-9)).toBe(true);
    expect(scene.camera.layers.mask & 2).toBe(2);

    const replacement = new THREE.MeshStandardMaterial();
    shear.material = replacement;
    scene.syncPlanCutMaterials();
    expect(replacement.clippingPlanes).toEqual([scene.planCutPlane]);

    scene.restorePlanCut();

    expect(shear.material.clippingPlanes).toBeNull();
    expect(shear.material.clipShadows).toBe(false);
    expect(normal.material.clippingPlanes).toBeNull();
    expect(light.visible).toBe(true);
    expect(ceilingSolid.visible).toBe(true);
    expect(inspection.visible).toBe(false);
    expect(inspection.material.clippingPlanes).toBe(inspectionPlanes);
    expect(platform.material.clippingPlanes).toBeNull();
    expect(scene.planCutRoot.visible).toBe(false);
    expect(scene.camera.layers.mask & 2).toBe(0);
  });

  it('renders the declared pipe-chase inspection layer above its transparent covers and restores normal state', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.exportRoot = new THREE.Group();
    const cover = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    cover.userData = { inspectionLayer: 'pipe-chase', inspectionOpacity: 0.18 };
    const pipe = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    pipe.userData = { inspectionLayer: 'pipe-chase', inspectionVisibleOnly: true };
    const otherCeiling = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    scene.exportRoot.add(cover);
    scene.exportRoot.add(pipe);
    scene.exportRoot.add(otherCeiling);

    scene.setPipeChaseInspectionVisible(true);
    expect(cover.renderOrder).toBe(80);
    expect((cover.material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(0.18);
    expect((cover.material as THREE.MeshStandardMaterial).depthWrite).toBe(false);
    expect(pipe.visible).toBe(true);
    expect(pipe.renderOrder).toBe(100);
    expect((pipe.material as THREE.MeshStandardMaterial).depthTest).toBe(false);

    scene.setPipeChaseInspectionVisible(false);
    expect(cover.renderOrder).toBe(0);
    expect((cover.material as THREE.MeshStandardMaterial).opacity).toBe(1);
    expect((cover.material as THREE.MeshStandardMaterial).depthWrite).toBe(true);
    expect(pipe.visible).toBe(false);
    expect(pipe.renderOrder).toBe(0);
    expect((pipe.material as THREE.MeshStandardMaterial).depthTest).toBe(true);
    expect(otherCeiling.renderOrder).toBeUndefined();
  });

  // ── 贴砖检视态与 HVAC / 管井检视态的相互隔离（DEC-2026-10-07-R08/R09）──
  // 这是行为级证明，比源码断言更强：真的去切贴砖开关，然后逐个断言 HVAC 侧状态毫发无损。

  const makeWallTileMesh = () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    mesh.userData = {
      inspectionLayer: 'wall-tile', inspectionVisibleOnly: true, inspectionOpacity: 0.55,
      wallId: 'w_mbath_south', along: [0, 1.2], zone: 'visible',
      inspectionInitial: { visible: false, opacity: 0.38, transparent: true, depthTest: true, depthWrite: false, renderOrder: 0 },
    };
    mesh.visible = false;
    return mesh;
  };
  const makePipeChaseMesh = () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    mesh.userData = { inspectionLayer: 'pipe-chase', inspectionOpacity: 0.18, inspectionVisibleOnly: true };
    return mesh;
  };
  /** 抓取 HVAC 侧可观测状态：HVAC 渲染器可见性 + 管井层的 renderOrder/材质/可见性。 */
  const snapshotHvac = (scene: any, pipe: THREE.Mesh) => ({
    hvacVisible: scene.hvacRenderer.isCoordinationVisible(),
    pipeRenderOrder: pipe.renderOrder,
    pipeOpacity: (pipe.material as THREE.MeshStandardMaterial).opacity,
    pipeDepthTest: (pipe.material as THREE.MeshStandardMaterial).depthTest,
    pipeVisible: pipe.visible,
  });

  it('toggling wall-tile inspection leaves HVAC and pipe-chase state untouched', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.exportRoot = new THREE.Group();
    const tile = makeWallTileMesh();
    const pipe = makePipeChaseMesh();
    const hvacEntity = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    hvacEntity.userData = { objectId: 'hvac:equipment:ac_master' };
    scene.exportRoot.add(tile);
    scene.exportRoot.add(pipe);
    scene.exportRoot.add(hvacEntity);
    // HVAC 侧：先置一个已知状态（这里置为可见，确保切换贴砖不会把它关掉）
    const hvacRenderer = { visible: true, isCoordinationVisible: () => hvacRenderer.visible, setCoordinationVisible: (v: boolean) => { hvacRenderer.visible = v; } };
    scene.hvacRenderer = hvacRenderer;

    const before = snapshotHvac(scene, pipe);

    scene.setWallTileInspectionVisible(true);
    // 贴砖层确实亮了
    expect(tile.visible).toBe(true);
    expect(tile.renderOrder).toBe(100);
    expect((tile.material as THREE.MeshStandardMaterial).depthTest).toBe(false);
    // HVAC / 管井侧一个字段都没变
    expect(snapshotHvac(scene, pipe)).toEqual(before);

    scene.setWallTileInspectionVisible(false);
    // 贴砖层回到初始态（按快照恢复，不是硬编码默认值）
    expect(tile.visible).toBe(false);
    expect(tile.renderOrder).toBe(0);
    expect((tile.material as THREE.MeshStandardMaterial).opacity).toBe(0.38);
    expect((tile.material as THREE.MeshStandardMaterial).depthTest).toBe(true);
    // HVAC / 管井侧仍然一个字段都没变
    expect(snapshotHvac(scene, pipe)).toEqual(before);
    // 与贴砖无关的实体不受影响
    expect(hvacEntity.renderOrder).toBeUndefined();
  });

  it('toggling HVAC coordination leaves wall-tile state untouched', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.exportRoot = new THREE.Group();
    const tile = makeWallTileMesh();
    // 先把贴砖层打开
    scene.exportRoot.add(tile);
    scene.setWallTileInspectionVisible(true);
    const tileOpen = { visible: tile.visible, renderOrder: tile.renderOrder, opacity: (tile.material as THREE.MeshStandardMaterial).opacity, depthTest: (tile.material as THREE.MeshStandardMaterial).depthTest };

    const pipe = makePipeChaseMesh();
    scene.exportRoot.add(pipe);
    const hvacRenderer = { visible: false, isCoordinationVisible: () => hvacRenderer.visible, setCoordinationVisible: (v: boolean) => { hvacRenderer.visible = v; } };
    scene.hvacRenderer = hvacRenderer;
    const pipeBefore = { renderOrder: pipe.renderOrder, opacity: (pipe.material as THREE.MeshStandardMaterial).opacity, depthTest: (pipe.material as THREE.MeshStandardMaterial).depthTest, visible: pipe.visible };

    // 开 HVAC（内部会连带切管井检视态）
    scene.setHvacCoordinationVisible(true);
    expect(hvacRenderer.visible).toBe(true);
    // 贴砖层状态完全没被动过
    expect({ visible: tile.visible, renderOrder: tile.renderOrder, opacity: (tile.material as THREE.MeshStandardMaterial).opacity, depthTest: (tile.material as THREE.MeshStandardMaterial).depthTest }).toEqual(tileOpen);
    // 管井层照 HVAC 语义正常变化（证明这条路径本身是活的，不是被我掐断了）
    expect(pipe.renderOrder).toBe(100);

    scene.setHvacCoordinationVisible(false);
    expect({ visible: tile.visible, renderOrder: tile.renderOrder, opacity: (tile.material as THREE.MeshStandardMaterial).opacity, depthTest: (tile.material as THREE.MeshStandardMaterial).depthTest }).toEqual(tileOpen);
    expect(pipe.renderOrder).toBe(0);
    expect(snapshotHvac(scene, pipe)).toEqual({ hvacVisible: false, pipeRenderOrder: pipe.renderOrder, pipeOpacity: (pipe.material as THREE.MeshStandardMaterial).opacity, pipeDepthTest: (pipe.material as THREE.MeshStandardMaterial).depthTest, pipeVisible: pipe.visible });
  });

  // ── 涂漆检视态与 贴砖 / HVAC / 管井检视态的相互隔离（墙顶面涂装 PKG-080）──
  // 与贴砖同款的行为级证明：切换涂漆开关，逐字段断言其他层毫发无损。

  const makePaintMesh = () => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    mesh.userData = {
      inspectionLayer: 'wall-paint', inspectionVisibleOnly: true, inspectionOpacity: 0.55,
      wallId: 'w_mbath_east', roomId: 'master_bedroom', along: [1.76, 3.2],
      inspectionInitial: { visible: false, opacity: 0.38, transparent: true, depthTest: true, depthWrite: false, renderOrder: 0 },
    };
    mesh.visible = false;
    return mesh;
  };

  it('toggling paint inspection leaves wall-tile, HVAC and pipe-chase state untouched', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.exportRoot = new THREE.Group();
    const paint = makePaintMesh();
    const tile = makeWallTileMesh();
    const pipe = makePipeChaseMesh();
    scene.exportRoot.add(paint);
    scene.exportRoot.add(tile);
    scene.exportRoot.add(pipe);
    const hvacRenderer = { visible: true, isCoordinationVisible: () => hvacRenderer.visible, setCoordinationVisible: (v: boolean) => { hvacRenderer.visible = v; } };
    scene.hvacRenderer = hvacRenderer;
    const snapshot = () => ({
      tile: { visible: tile.visible, renderOrder: tile.renderOrder, opacity: (tile.material as THREE.MeshStandardMaterial).opacity },
      pipe: { renderOrder: pipe.renderOrder, opacity: (pipe.material as THREE.MeshStandardMaterial).opacity, depthTest: (pipe.material as THREE.MeshStandardMaterial).depthTest, visible: pipe.visible },
      hvac: hvacRenderer.isCoordinationVisible(),
    });
    const before = snapshot();

    scene.setPaintInspectionVisible(true);
    expect(paint.visible).toBe(true);
    expect(paint.renderOrder).toBe(100);
    expect((paint.material as THREE.MeshStandardMaterial).depthTest).toBe(false);
    expect(snapshot()).toEqual(before);

    scene.setPaintInspectionVisible(false);
    expect(paint.visible).toBe(false);
    expect(paint.renderOrder).toBe(0);
    expect((paint.material as THREE.MeshStandardMaterial).opacity).toBe(0.38);
    expect((paint.material as THREE.MeshStandardMaterial).depthTest).toBe(true);
    expect(snapshot()).toEqual(before);
  });

  it('toggling wall-tile and HVAC coordination leaves paint state untouched', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.exportRoot = new THREE.Group();
    const paint = makePaintMesh();
    scene.exportRoot.add(paint);
    scene.setPaintInspectionVisible(true);
    const paintOpen = {
      visible: paint.visible,
      renderOrder: paint.renderOrder,
      opacity: (paint.material as THREE.MeshStandardMaterial).opacity,
      depthTest: (paint.material as THREE.MeshStandardMaterial).depthTest,
    };

    const tile = makeWallTileMesh();
    const pipe = makePipeChaseMesh();
    scene.exportRoot.add(tile);
    scene.exportRoot.add(pipe);
    const hvacRenderer = { visible: false, isCoordinationVisible: () => hvacRenderer.visible, setCoordinationVisible: (v: boolean) => { hvacRenderer.visible = v; } };
    scene.hvacRenderer = hvacRenderer;

    // 贴砖与 HVAC 两条路径都真实生效（tile / pipe 都动），但涂漆层一动不动
    scene.setWallTileInspectionVisible(true);
    expect(tile.visible).toBe(true);
    scene.setHvacCoordinationVisible(true);
    expect(hvacRenderer.isCoordinationVisible()).toBe(true);
    expect(pipe.renderOrder).toBe(100);
    expect({ visible: paint.visible, renderOrder: paint.renderOrder, opacity: (paint.material as THREE.MeshStandardMaterial).opacity, depthTest: (paint.material as THREE.MeshStandardMaterial).depthTest }).toEqual(paintOpen);

    scene.setHvacCoordinationVisible(false);
    scene.setWallTileInspectionVisible(false);
    expect({ visible: paint.visible, renderOrder: paint.renderOrder, opacity: (paint.material as THREE.MeshStandardMaterial).opacity, depthTest: (paint.material as THREE.MeshStandardMaterial).depthTest }).toEqual(paintOpen);
  });

  it('paint audit surface reports per-room scope, missing walls and double-counting guards', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.exportRoot = new THREE.Group();
    // 旧 mock 只给 exportRoot 就够（审计从 wall mesh 的 geometry.parameters 反推墙长墙高）；
    // 现在墙长走 wallSegmentIndex、墙高走 rooms（HouseScene.ts:1099-1102），两者都必须按真实布局补齐。
    scene.wallSegmentIndex = realWallSegments;
    scene.rooms = realRooms;
    // regionId 指向声明；一段声明可能被门洞拆成多块（objectId 带 :sN 后缀）
    const mk = (objectId: string, regionId: string, wall: string, room: string, along: [number, number], regionAlong: [number, number], height: number) => {
      const mesh = makePaintMesh();
      mesh.userData.objectId = objectId;
      mesh.userData.regionId = regionId;
      mesh.userData.wallId = wall;
      mesh.userData.roomId = room;
      mesh.userData.along = along;
      mesh.userData.regionAlong = regionAlong;
      mesh.userData.inspectionInitial.bottom = 0;
      const geo = new THREE.BoxGeometry();
      (geo as any).parameters = { width: along[1] - along[0], height };
      mesh.geometry = geo;
      scene.exportRoot.add(mesh);
      return mesh;
    };
    mk('paint_master_bedroom_w_mbath_east', 'paint_master_bedroom_w_mbath_east', 'w_mbath_east', 'master_bedroom', [1.76, 3.2], [1.76, 3.2], 2.8);
    mk('paint_bedroom_nw_w_mbath_east', 'paint_bedroom_nw_w_mbath_east', 'w_mbath_east', 'bedroom_nw', [0, 3.2], [0, 3.2], 2.8);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    wall.userData = { type: 'wall', objectId: 'w_mbath_east' };
    (wall.geometry as any).parameters = { width: 3.2, height: 2.8, depth: 0.12 };
    scene.exportRoot.add(wall);

    const status = scene.getPaintInspectionStatus();
    expect(status.highlightedIn3d).toBe('walls_and_declared_sill_faces');
    expect(status.byRoom['master_bedroom'].lengthM).toBeCloseTo(1.44);
    expect(status.byRoom['bedroom_nw'].lengthM).toBeCloseTo(3.2);
    expect(status.wallAreaSqm).toBeCloseTo(1.44 * 2.8 + 3.2 * 2.8);
    // 段数按声明计，不按网格计（拆洞会多块）
    expect(status.byRoom['master_bedroom'].segments).toBe(1);
    expect(status.included).toEqual(['paint_bedroom_nw_w_mbath_east', 'paint_master_bedroom_w_mbath_east']);
    // 同一面墙的双面涂漆按 (墙, 房间) 判重，不是跨房间判重
    expect(status.ready).toBe(true);
    expect(scene.inspectPaintRegions().checks.duplicateOverlaps).toEqual([]);
    expect(scene.inspectPaintRegions().checks.outOfWallSpan).toEqual([]);

    // 同房重叠 → 必须抓到
    mk('paint_master_bedroom_w_mbath_east_dup', 'paint_master_bedroom_w_mbath_east_dup', 'w_mbath_east', 'master_bedroom', [1.0, 2.0], [1.0, 2.0], 2.8);
    const dup = scene.inspectPaintRegions().checks.duplicateOverlaps;
    expect(dup.length).toBeGreaterThan(0);
    expect(scene.getPaintInspectionStatus().ready).toBe(false);

    // 同房超墙长 → 必须抓到（跨房间允许，双面涂漆合法）
    const overflow = Object.create(HouseScene.prototype) as any;
    overflow.exportRoot = new THREE.Group();
    // 旧 mock 用虚构墙 w_short（长度靠 geometry.parameters.width=2 反推）；现在墙长来自
    // wallSegmentIndex，虚构 id 在索引里查不到只会进 missingWallRefs、根本触发不到越界判定，
    // 所以换成真实布局里主卧的涂装墙 w_mbath_south（model-geometry：v_mb_sw→v_mbath_se，2.60m）。
    overflow.wallSegmentIndex = realWallSegments;
    overflow.rooms = realRooms;
    const meshA = makePaintMesh();
    meshA.userData.objectId = 'a';
    meshA.userData.regionId = 'a';
    meshA.userData.wallId = 'w_mbath_south';
    meshA.userData.roomId = 'master_bedroom';
    meshA.userData.along = [0, 3];
    meshA.userData.regionAlong = [0, 3];
    const geoA = new THREE.BoxGeometry();
    (geoA as any).parameters = { width: 3, height: 2.8 };
    meshA.geometry = geoA;
    const shortWall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    shortWall.userData = { type: 'wall', objectId: 'w_mbath_south' };
    // 墙 mesh 的 geometry.parameters 现已不被审计读取（墙长走 wallSegmentIndex），
    // 这里仍按真实尺寸写，避免留下与索引不一致的假几何。
    (shortWall.geometry as any).parameters = { width: 2.6, height: 2.8, depth: 0.12 };
    overflow.exportRoot.add(meshA);
    overflow.exportRoot.add(shortWall);
    expect(overflow.inspectPaintRegions().checks.outOfWallSpan.length).toBeGreaterThan(0);

    // 引用了场景里不存在的墙 → missing 且 not ready
    const missing = Object.create(HouseScene.prototype) as any;
    missing.exportRoot = new THREE.Group();
    // 同上：索引/房高必须给（真实布局），否则 for-of 先抛 not iterable，压根走不到 missing 判定；
    // w_nowhere 不在真实索引里，正是本用例要的「引用了不存在的墙」。
    missing.wallSegmentIndex = realWallSegments;
    missing.rooms = realRooms;
    const orphan = makePaintMesh();
    orphan.userData.objectId = 'orphan';
    orphan.userData.regionId = 'orphan';
    orphan.userData.wallId = 'w_nowhere';
    const orphanGeo = new THREE.BoxGeometry();
    (orphanGeo as any).parameters = { width: 1, height: 2.8 };
    orphan.geometry = orphanGeo;
    missing.exportRoot.add(orphan);
    expect(missing.inspectPaintRegions().checks.missingWallRefs).toContain('w_nowhere');
    expect(missing.getPaintInspectionStatus().ready).toBe(false);
  });

  it('paint status reports net area and the door gap it deducted', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.exportRoot = new THREE.Group();
    // 旧 mock 只给 exportRoot：墙长靠 wall mesh 的 geometry.parameters.width=3 反推，
    // 墙高根本没被用到。现在两者都来自 wallSegmentIndex / rooms（HouseScene.ts:1099-1102），
    // 所以必须补真实索引；顺带把虚构墙 w_x 换成真实布局里书房北墙 w_st_north
    // （model-geometry：v_mb_ne→v_st_ne，2.99m；model-geometry 的 paint_study_w_st_north 正是 [0, 2.99]），
    // 2.99m 声明的墙长依据从此是真的，不是测试里手编的 3。2026-11-27 量房回填后该墙为 2.99m，
    // 沿用旧 3.00m 会触发 outOfWallSpan、ready 恒 false。
    scene.wallSegmentIndex = realWallSegments;
    scene.rooms = realRooms;
    const mk = (objectId: string, regionId: string, along: [number, number], regionAlong: [number, number], width: number, height: number, rectBottom = 0) => {
      const mesh = makePaintMesh();
      mesh.userData.objectId = objectId;
      mesh.userData.regionId = regionId;
      mesh.userData.wallId = 'w_st_north';
      mesh.userData.roomId = 'study';
      mesh.userData.along = along;
      mesh.userData.regionAlong = regionAlong;
      mesh.userData.rectBottom = rectBottom;
      const geo = new THREE.BoxGeometry();
      (geo as any).parameters = { width, height };
      mesh.geometry = geo;
      scene.exportRoot.add(mesh);
      return mesh;
    };
    const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    wall.userData = { type: 'wall', objectId: 'w_st_north' };
    (wall.geometry as any).parameters = { width: 2.99, height: 2.8, depth: 0.12 };
    scene.exportRoot.add(wall);
    // 一段 2.99m 声明被 0.9m 门洞拆成 左条 + 右条 + 楣上通长带
    mk('r:s0', 'r', [0, 1.05], [0, 2.99], 1.05, 2.1, 0);
    mk('r:s1', 'r', [1.95, 2.99], [0, 2.99], 1.04, 2.1, 0);
    mk('r:s2', 'r', [0, 2.99], [0, 2.99], 2.99, 0.7, 2.1);

    const status = scene.getPaintInspectionStatus();
    expect(status.grossWallAreaSqm).toBeCloseTo(8.372, 3); // 2.99 × 2.8
    expect(status.wallAreaSqm).toBeCloseTo(6.482, 3);     // 1.05×2.1 + 1.04×2.1 + 2.99×0.7
    expect(status.gapAreaSqm).toBeCloseTo(1.89, 3);        // 0.9 × 2.1
    expect(status.byRoom['study'].segments).toBe(1);
    expect(status.ready).toBe(true);
  });

  it('wall-tile audit surface reports declared tiers and detects double-counted overlaps', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.exportRoot = new THREE.Group();
    const mk = (id: string, wall: string, along: [number, number], height: number, zone = 'visible', opts: { bottom?: number; roomId?: string } = {}) => {
      const mesh = makeWallTileMesh();
      mesh.userData.objectId = id;
      mesh.userData.wallId = wall;
      mesh.userData.along = along;
      mesh.userData.zone = zone;
      mesh.userData.roomId = opts.roomId;
      mesh.userData.bottom = opts.bottom ?? 0;
      mesh.userData.inspectionInitial.bottom = opts.bottom ?? 0;
      // 用真实尺寸替换 BoxGeometry，供 inspect 读取 width/height
      const geo = new THREE.BoxGeometry();
      (geo as any).parameters = { width: along[1] - along[0], height };
      mesh.geometry = geo;
      scene.exportRoot.add(mesh);
      return mesh;
    };
    mk('walltile_kitchen_ent_west', 'w_ent_west', [0.5, 2.9], 0.9, 'covered', { roomId: 'kitchen' });
    mk('walltile_kitchen_vrv_east', 'w_vrv_east', [0, 1], 0.9, 'visible', { roomId: 'kitchen' });
    mk('walltile_mbath_south_shower', 'w_mbath_south', [0, 1.2], 1.8, 'visible', { roomId: 'master_bath' });
    mk('walltile_mbath_south_dry', 'w_mbath_south', [1.2, 2.6], 0.3, 'visible', { roomId: 'master_bath' });
    // 参照墙：只有存在的墙才不会进 missingWallRefs
    const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    wall.userData = { type: 'wall', objectId: 'w_mbath_south' };
    scene.exportRoot.add(wall);

    const status = scene.getWallTileInspectionStatus();
    expect(status.byRoom['厨房'].lengthM).toBeCloseTo(3.4);
    expect(status.byRoom['主卫'].lengthM).toBeCloseTo(2.6);
    expect(status.byHeightTier['1.80'].segments).toBe(1);
    expect(status.byHeightTier['0.90'].segments).toBe(2);
    expect(status.byHeightTier['0.30'].segments).toBe(1);
    expect(status.totalAreaSqm).toBeCloseTo(3.4 * 0.9 + 1.2 * 1.8 + 1.4 * 0.3);
    expect(status.coveredAreaSqm).toBeCloseTo(2.4 * 0.9);
    expect(status.visibleAreaSqm).toBeCloseTo(1.0 * 0.9 + 1.2 * 1.8 + 1.4 * 0.3);
    // w_ent_west / w_vrv_east 未在场景中建墙 mesh → ready=false 且列入 missing
    expect(status.ready).toBe(false);
    expect(status.missing).toContain('w_ent_west');
    expect(status.missing).toContain('w_vrv_east');
    const detail = scene.inspectWallTileRegions();
    expect(detail.checks.duplicateOverlaps).toEqual([]);

    // 再造一段与既有区间重叠的声明 → 必须被抓到（防双计）
    mk('walltile_mbath_south_dup', 'w_mbath_south', [1.0, 2.0], 0.3);
    expect(scene.inspectWallTileRegions().checks.duplicateOverlaps.length).toBeGreaterThan(0);

    // R11：同一面墙同一侧脸上下堆叠（along 重叠但竖向只贴边）不算双计——
    // 灶台挡水条 0.90→1.40 叠在东墙 0→0.90 杂砖带之上。
    mk('walltile_kitchen_ent_hood_wall', 'w_ent_west', [0.5, 2.9], 0.5, 'visible', { bottom: 0.9, roomId: 'kitchen' });
    expect(scene.inspectWallTileRegions().checks.duplicateOverlaps.filter((o: string) => o.includes('w_ent_west'))).toEqual([]);
    // 竖向也重叠才算双计
    mk('walltile_kitchen_ent_dup_full', 'w_ent_west', [0.5, 2.9], 0.95, 'visible', { bottom: 0, roomId: 'kitchen' });
    expect(scene.inspectWallTileRegions().checks.duplicateOverlaps.filter((o: string) => o.includes('w_ent_west')).length).toBeGreaterThan(0);

    // R11 D4：防水台 L 型两段共用 along、竖面 0→0.15 与台面 0.15→0.30 竖直接边，不算双计
    mk('silltile_living_south_front', 'w_liv_south', [0, 6.2], 0.15, 'visible', { bottom: 0, roomId: 'living_dining' });
    mk('silltile_living_south_top', 'w_liv_south', [0, 6.2], 0.15, 'visible', { bottom: 0.15, roomId: 'living_dining' });
    expect(scene.inspectWallTileRegions().checks.duplicateOverlaps.filter((o: string) => o.includes('w_liv_south'))).toEqual([]);
    expect(scene.getWallTileInspectionStatus().byRoom['客厅'].areaSqm).toBeCloseTo(0.93 + 0.93, 4);
  });

  it('wall-tile audit reads ShapeGeometry underside area without requiring plane parameters', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.exportRoot = new THREE.Group();
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(3, 0);
    shape.lineTo(3, 2);
    shape.lineTo(0, 2);
    shape.closePath();
    const underside = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshStandardMaterial());
    underside.userData = {
      objectId: 'silltile_bedroom_nw_north_underside',
      wallId: 'w_nw_north',
      roomId: 'bedroom_nw',
      kind: 'sill-underside',
      along: [0, 3],
      bottom: 2.12,
      zone: 'visible',
      inspectionLayer: 'wall-tile',
      inspectionInitial: { bottom: 2.12 },
    };
    scene.exportRoot.add(underside);

    const status = scene.getWallTileInspectionStatus();
    expect(status.byRoom['西北次卧'].lengthM).toBe(0);
    expect(status.byRoom['西北次卧'].areaSqm).toBeCloseTo(6, 5);
    expect(status.totalAreaSqm).toBeCloseTo(6, 5);
  });

  it('makes only inspection-declared ceiling covers translucent during HVAC inspection', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    const inspected = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    inspected.userData = { inspectionLayer: 'pipe-chase', inspectionOpacity: 0.18 };
    const ordinary = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    scene.ceilingMeshes = [inspected, ordinary];
    scene.hvacRenderer = { isCoordinationVisible: () => true };

    scene.setCeilingVisible(true);
    expect((inspected.material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(0.18);
    expect(inspected.renderOrder).toBe(80);
    expect((ordinary.material as THREE.MeshStandardMaterial).opacity).toBe(1);
    expect(ordinary.renderOrder).toBe(0);
  });

  /** 吊顶可见性用例的最小替身：只挂 setMode / 开关 / 图层会碰到的协作者（暖通协调态带记忆）。 */
  function ceilingVisibilityStub() {
    const scene = Object.create(HouseScene.prototype) as any;
    const ceiling = { visible: true, material: { opacity: 1 }, raycast: vi.fn() };
    const coordination = { visible: false };
    scene.ceilingMeshes = [ceiling];
    scene.hvacRenderer = {
      isCoordinationVisible: () => coordination.visible,
      setCoordinationVisible: (visible: boolean) => { coordination.visible = visible; },
    };
    scene.controls = {};
    scene.isTopDown = () => false;
    scene.topDownView = { enable: vi.fn(), disable: vi.fn(), isOrthographicActive: () => false };
    scene.infrastructureMeshes = [];
    scene.requestRender = vi.fn();
    scene.setPipeChaseInspectionVisible = vi.fn();
    scene.syncPlanCutHvacVisibility = vi.fn();
    scene.setCeilingVisible = vi.fn((visible: boolean) => { ceiling.visible = visible; });
    scene.camera = { position: { y: 1.6 } };
    scene.roofTopY = 2.9;
    return { scene, ceiling };
  }

  it('相机高过屋顶面时轨道模式自动不画吊顶（看全屋），降回屋顶面以下恢复实心，带迟滞', () => {
    const { scene, ceiling } = ceilingVisibilityStub();
    scene.setMode('orbit');
    expect(ceiling.visible).toBe(true);
    scene.camera.position.y = 14; // 首屏总览机位：不画吊顶才看得到房间
    scene.setMode('orbit');
    expect(ceiling.visible).toBe(false);
    scene.camera.position.y = 2.95; // 屋顶面 2.90 + 0.15 迟滞带内：保持不画
    scene.setMode('orbit');
    expect(ceiling.visible).toBe(false);
    scene.camera.position.y = 2.9;
    scene.setMode('orbit');
    expect(ceiling.visible).toBe(true);
    // 相机变化事件单独驱动，不必切模式
    scene.camera.position.y = 5;
    scene.syncCeilingVisibilityForCamera();
    expect(ceiling.visible).toBe(false);
    scene.camera.position.y = 1.7;
    scene.syncCeilingVisibilityForCamera();
    expect(ceiling.visible).toBe(true);
    // 第一人称不受相机高度影响（始终画吊顶）
    scene.camera.position.y = 14;
    scene.setMode('first-person');
    expect(ceiling.visible).toBe(true);
  });

  it('轨道与第一人称默认都画吊顶；俯视隐藏；「吊顶透视」开着时轨道模式整片不画（2026-12-26 业主裁定）', () => {
    const { scene, ceiling } = ceilingVisibilityStub();
    scene.setMode('orbit');
    expect(ceiling.visible).toBe(true);
    scene.setMode('first-person');
    expect(ceiling.visible).toBe(true);
    scene.setMode('top-down');
    expect(ceiling.visible).toBe(false);
    scene.setMode('orbit');
    expect(ceiling.visible).toBe(true);

    scene.setCeilingXray(true);
    expect(scene.isCeilingXray()).toBe(true);
    expect(ceiling.visible).toBe(false);
    // 透视只作用于轨道：第一人称始终画吊顶（沉浸），回轨道继续不画。
    scene.setMode('first-person');
    expect(ceiling.visible).toBe(true);
    scene.setMode('orbit');
    expect(ceiling.visible).toBe(false);
    scene.setCeilingXray(false);
    expect(scene.isCeilingXray()).toBe(false);
    expect(ceiling.visible).toBe(true);
  });

  it('吊顶透视与暖通协调层叠加：图层开关不把吊顶放出来，图层快照随透视状态对齐', () => {
    const { scene, ceiling } = ceilingVisibilityStub();
    scene.setMode('orbit');

    // 图层开着时开透视 → 不画；关层后仍不画（快照里的「开层前可见性」已对齐到透视态）。
    scene.setHvacCoordinationVisible(true);
    expect(ceiling.visible).toBe(true);
    scene.setCeilingXray(true);
    expect(ceiling.visible).toBe(false);
    scene.setHvacCoordinationVisible(false);
    expect(ceiling.visible).toBe(false);

    // 反向：先开透视再开图层（图层不能把吊顶放出来）；图层开着时关透视 → 关层后回到实心。
    scene.setHvacCoordinationVisible(true);
    expect(ceiling.visible).toBe(false);
    scene.setCeilingXray(false);
    expect(ceiling.visible).toBe(true);
    scene.setHvacCoordinationVisible(false);
    expect(ceiling.visible).toBe(true);
  });

  it('links electrical topology into overview and restores its prior visibility', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    const ceiling = { visible: false, material: { opacity: 0.7 }, raycast: vi.fn() };
    const infrastructure = { visible: false };
    const electricalGroup = { visible: false, children: [{}] };
    scene.ceilingMeshes = [ceiling];
    scene.infrastructureMeshes = [infrastructure];
    scene.ceilingRaycast = [];
    scene.hvacRenderer = { isCoordinationVisible: () => false };
    scene.mepRenderer = {
      group: { visible: false },
      getOpacityMultiplier: () => 0.4,
      setOpacityMultiplier: vi.fn(),
    };
    scene.electricalTopologyRenderer = { group: electricalGroup };
    scene.setCeilingVisible = vi.fn((visible: boolean) => { ceiling.visible = visible; });
    scene.setHvacCoordinationVisible = vi.fn();
    scene.setMepCoordinationVisible = vi.fn();
    scene.setElectricalTopologyVisible = vi.fn((visible: boolean) => { electricalGroup.visible = visible; });
    scene.requestRender = vi.fn();

    scene.setMepOverviewVisible(true, true);
    expect(electricalGroup.visible).toBe(true);
    expect(scene.mepOverviewState.electricalTopology).toBe(false);

    scene.setMepOverviewVisible(false, false);
    expect(electricalGroup.visible).toBe(false);
    expect(scene.setElectricalTopologyVisible).toHaveBeenLastCalledWith(false);
  });

  it('shows pump reserve envelopes only while an MEP inspection layer is active', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    const reserve = new THREE.Group();
    reserve.userData = { inspectionLayer: 'pump-reserve', inspectionVisibleOnly: true };
    reserve.visible = false;
    const wire = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    wire.userData = { inspectionLayer: 'pump-reserve', inspectionVisibleOnly: true };
    wire.visible = false;
    reserve.add(wire);
    scene.infrastructureMeshes = [reserve];
    scene.batcher = { setUnitVisible: vi.fn() };
    scene.mepRenderer = { setVisible: vi.fn() };
    scene.requestRender = vi.fn();

    scene.setMepCoordinationVisible(true);
    expect(reserve.visible).toBe(true);
    expect(wire.visible).toBe(true);
    expect(scene.batcher.setUnitVisible).toHaveBeenLastCalledWith(reserve, true);

    scene.mepOverviewState = {};
    scene.setMepCoordinationVisible(false);
    expect(reserve.visible).toBe(true);
    expect(wire.visible).toBe(true);

    scene.mepOverviewState = undefined;
    scene.setMepCoordinationVisible(false);
    expect(reserve.visible).toBe(false);
    expect(wire.visible).toBe(false);
    expect(scene.batcher.setUnitVisible).toHaveBeenLastCalledWith(reserve, false);
  });

  it('shows the water entry anchor only while an MEP inspection layer is active', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    const anchor = new THREE.Group();
    anchor.userData = { inspectionLayer: 'water-entry', inspectionVisibleOnly: true };
    anchor.visible = false;
    const wire = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    wire.userData = { inspectionLayer: 'water-entry', inspectionVisibleOnly: true };
    wire.visible = false;
    anchor.add(wire);
    scene.infrastructureMeshes = [anchor];
    scene.batcher = { setUnitVisible: vi.fn() };
    scene.mepRenderer = { setVisible: vi.fn() };
    scene.requestRender = vi.fn();
    scene.rooms = { kitchen: { name: '厨房' } };

    scene.setMepCoordinationVisible(true);
    expect(anchor.visible).toBe(true);
    expect(wire.visible).toBe(true);
    expect(scene.batcher.setUnitVisible).toHaveBeenLastCalledWith(anchor, true);

    scene.mepOverviewState = {};
    scene.setMepCoordinationVisible(false);
    expect(anchor.visible).toBe(true);
    expect(wire.visible).toBe(true);

    scene.mepOverviewState = undefined;
    scene.setMepCoordinationVisible(false);
    expect(anchor.visible).toBe(false);
    expect(wire.visible).toBe(false);
    expect(scene.batcher.setUnitVisible).toHaveBeenLastCalledWith(anchor, false);
    expect((scene as any).objectDisplayName('plumbing:water_entry', 'plumbing', 'kitchen', 'water_supply')).toContain('入户阀件锚点');
  });

  it('should initialize', () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    expect(scene).toBeDefined();
    expect(scene.getScene()).toBeDefined();
    expect(scene.getCamera()).toBeDefined();
    expect(scene.activeCamera).toBe(scene.getCamera());
    scene.frameTopDown(0, 16, -2, 12);
    expect(scene.isTopDown()).toBe(true);
    expect((scene.activeCamera as THREE.OrthographicCamera).isOrthographicCamera).toBe(true);
    scene.setTopDown(false);
    scene.cameraAnimator.update(400);
    expect(scene.activeCamera).toBe(scene.getCamera());
    expect(scene.getCamera().fov).toBe(55);
    expect(contentRoot(scene).name).toBe('HOUSE_EXPORT');
    expect(scene.getViewOnlyRoot().name).toBe('HOUSE_VIEW_ONLY');
    expect(contentRoot(scene).parent).toBe(scene.getScene());
    expect(scene.getViewOnlyRoot().parent).toBe(scene.getScene());
  });

  it('render quality: 桌面默认走 composer，关闭后回到直渲', () => {
    (RenderPostPipeline as unknown as { instances: unknown[] }).instances.length = 0;
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    expect(scene.getRenderQuality()).toBe('enhanced');
    scene.render();
    const pipeline = (RenderPostPipeline as unknown as { instances: Array<{ render: ReturnType<typeof vi.fn>; setCamera: ReturnType<typeof vi.fn> }> }).instances[0];
    expect(pipeline.setCamera).toHaveBeenCalledWith(scene.getCamera());
    expect(pipeline.render).toHaveBeenCalledTimes(1);
    expect(scene.renderer.render).not.toHaveBeenCalled();

    scene.setRenderQuality('plain');
    scene.render();
    expect(scene.getRenderQuality()).toBe('plain');
    expect(scene.renderer.render).toHaveBeenCalledTimes(1);
  });

  it('interaction: 轨道开始关遮蔽，阻尼期间持续关，停下那一帧恢复', () => {
    (RenderPostPipeline as unknown as { instances: unknown[] }).instances.length = 0;
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    scene.render();
    const pipeline = (RenderPostPipeline as unknown as { instances: Array<{ render: ReturnType<typeof vi.fn>; setAoEnabled: ReturnType<typeof vi.fn> }> }).instances[0];
    const controls = (scene as any).controls as { updateResult: boolean; dispatch: (type: string) => void };
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(true);

    controls.dispatch('start');
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(false);
    expect(scene.getRenderQuality()).toBe('enhanced');

    controls.updateResult = true;
    controls.dispatch('end');
    scene.updateCameras();
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(false);

    controls.updateResult = false;
    scene.updateCameras();
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(true);
    scene.renderFrame();
    expect(pipeline.render).toHaveBeenCalledTimes(2);
  });

  it('interaction: 相机动画完成帧恢复遮蔽，用户主动关闭时不被打开', () => {
    (RenderPostPipeline as unknown as { instances: unknown[] }).instances.length = 0;
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    scene.render();
    const pipeline = (RenderPostPipeline as unknown as { instances: Array<{ setAoEnabled: ReturnType<typeof vi.fn> }> }).instances[0];

    scene.cameraAnimator.animateTo(new THREE.Vector3(10, 2, 8), new THREE.Vector3(8, 1, 4), 100);
    scene.updateCameras();
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(false);
    scene.cameraAnimator.update(1000);
    scene.updateCameras();
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(true);

    scene.setAmbientOcclusionEnabled(false);
    scene.setExternalCameraMotion(true);
    scene.setExternalCameraMotion(false);
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(false);
  });

  it('interaction: 第一人称运动上报与轨道/动画共用同一个遮蔽门', () => {
    (RenderPostPipeline as unknown as { instances: unknown[] }).instances.length = 0;
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    scene.render();
    const pipeline = (RenderPostPipeline as unknown as { instances: Array<{ setAoEnabled: ReturnType<typeof vi.fn> }> }).instances[0];
    scene.setExternalCameraMotion(true);
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(false);
    scene.setExternalCameraMotion(false);
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(true);
  });

  it('render quality: 粗指针设备默认直渲', () => {
    (RenderPostPipeline as unknown as { instances: unknown[] }).instances.length = 0;
    vi.stubGlobal('window', { ...mockWindow, matchMedia: () => ({ matches: true }) });
    try {
      const canvas = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
      } as unknown as HTMLCanvasElement;
      const scene = new HouseScene(canvas);
      expect(scene.getRenderQuality()).toBe('plain');
      scene.render();
      expect(scene.renderer.render).toHaveBeenCalledTimes(1);
      expect((RenderPostPipeline as unknown as { instances: unknown[] }).instances).toHaveLength(0);
    } finally {
      vi.stubGlobal('window', mockWindow);
    }
  });

  it('ambient occlusion: 创建前后都能切换，且不关闭轮廓线', () => {
    (RenderPostPipeline as unknown as { instances: unknown[] }).instances.length = 0;
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    scene.setAmbientOcclusionEnabled(false);
    scene.render();
    const pipeline = (RenderPostPipeline as unknown as { instances: Array<{ setAoEnabled: ReturnType<typeof vi.fn> }> }).instances[0];
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(false);
    scene.setAmbientOcclusionEnabled(true);
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(true);
  });

  it('俯视态挂起遮蔽、退出后恢复用户开关（合流约定：俯视只留轮廓线）', () => {
    (RenderPostPipeline as unknown as { instances: unknown[] }).instances.length = 0;
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    scene.render();
    const pipeline = (RenderPostPipeline as unknown as { instances: Array<{ setAoEnabled: ReturnType<typeof vi.fn> }> }).instances[0];
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(true);
    scene.frameTopDown(0, 16, -2, 12);
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(false);
    scene.setTopDown(false);
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(true);
    // 用户关掉的遮蔽不因进出俯视被打开
    scene.setAmbientOcclusionEnabled(false);
    scene.frameTopDown(0, 16, -2, 12);
    scene.setTopDown(false);
    expect(pipeline.setAoEnabled).toHaveBeenLastCalledWith(false);
  });

  it('俯视下出帧：后期管线跟随正交活动相机', () => {
    (RenderPostPipeline as unknown as { instances: unknown[] }).instances.length = 0;
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    scene.render();
    scene.frameTopDown(0, 16, -2, 12);
    scene.render();
    const pipeline = (RenderPostPipeline as unknown as { instances: Array<{ setCamera: ReturnType<typeof vi.fn>; render: ReturnType<typeof vi.fn> }> }).instances[0];
    expect((scene.activeCamera as THREE.OrthographicCamera).isOrthographicCamera).toBe(true);
    expect(pipeline.setCamera).toHaveBeenLastCalledWith(scene.activeCamera);
    expect(pipeline.render).toHaveBeenCalledTimes(2);
  });

  it('resize/dispose: composer 同步尺寸并释放', () => {
    (RenderPostPipeline as unknown as { instances: unknown[] }).instances.length = 0;
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    scene.render();
    const pipeline = (RenderPostPipeline as unknown as { instances: Array<{ setSize: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }> }).instances[0];
    (scene as unknown as { onResize: () => void }).onResize();
    expect(pipeline.setSize).toHaveBeenCalledWith(800, 600, 1);
    scene.dispose();
    expect(pipeline.dispose).toHaveBeenCalledTimes(1);
  });

  it('keeps business roots stable and avoids duplicate objects across rebuilds', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const exportRoot = contentRoot(scene);
    const viewOnlyRoot = scene.getViewOnlyRoot();
    const projectData = {
      house: { rooms: [{ id: 'living_room', name: 'Living', x: 0, z: 0, width: 5, depth: 4, height: 3, type: 'public' as const }] },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);
    const firstCount = exportRoot.children.length;
    await scene.buildFromCatalog(projectData);
    expect(contentRoot(scene)).toBe(exportRoot);
    expect(scene.getViewOnlyRoot()).toBe(viewOnlyRoot);
    expect(exportRoot.children.length).toBe(firstCount);
    expect(viewOnlyRoot.parent).toBe(scene.getScene());
    expect(scene.getScene().children.filter((child) => child === exportRoot)).toHaveLength(1);
    expect(scene.getScene().children.filter((child) => child === viewOnlyRoot)).toHaveLength(1);
  });

  it('should render rooms from catalog', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'living_room', name: 'Living', x: 0, z: 0, width: 5, depth: 4, height: 3, type: 'public' as const },
          { id: 'bedroom', name: 'Bedroom', x: 6, z: 0, width: 4, depth: 3, height: 3, type: 'private' as const },
        ],
      },
      topics: [],
    };

    await scene.buildFromCatalog(projectData);
    expect(Object.keys(scene.rooms).length).toBe(2);
    expect(scene.rooms['living_room']).toBeDefined();
    expect(scene.rooms['bedroom']).toBeDefined();
  });

  it('uses default layout bounds before a catalog is loaded', () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    expect((scene as any).topDownLayoutBounds).toEqual({
      minX: -1.6,
      maxX: 16.4,
      minZ: -2.9,
      maxZ: 12.0,
    });
  });

  it('computes layout bounds from rooms and platform after buildFromCatalog', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'entry_garden', name: 'Entry Garden', x: -2, z: -3, width: 4, depth: 6, height: 3, type: 'public' as const },
          { id: 'living_room', name: 'Living', x: 5, z: 2, width: 6, depth: 4, height: 3, type: 'public' as const },
        ],
        platform: { id: 'east_platform', name: 'East Platform', x: 12, z: -1, width: 4, depth: 2, height: 0.15, type: 'service' as const },
      },
      topics: [],
    };

    await scene.buildFromCatalog(projectData);
    const bounds = (scene as any).topDownLayoutBounds;
    expect(bounds.minX).toBeCloseTo(-4);
    expect(bounds.maxX).toBeCloseTo(14);
    expect(bounds.minZ).toBeCloseTo(-6);
    expect(bounds.maxZ).toBeCloseTo(4);
    expect((scene as any).topDownView.options.bounds).toEqual(bounds);
  });

  it('includes wall scene elements in layout bounds', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'room1', name: 'Room 1', x: 0, z: 0, width: 4, depth: 4, height: 3, type: 'public' as const },
        ],
        sceneElements: [
          { type: 'wall' as const, id: 'wall:outer', x1: -2, z1: -2, x2: -2, z2: 2, thickness: 0.12, line_datum: 'centerline' as const },
        ],
      },
      topics: [],
    };

    await scene.buildFromCatalog(projectData);
    const bounds = (scene as any).topDownLayoutBounds;
    expect(bounds.minX).toBeCloseTo(-2.06);
    expect(bounds.maxX).toBeCloseTo(2);
    expect(bounds.minZ).toBeCloseTo(-2);
    expect(bounds.maxZ).toBeCloseTo(2);
  });

  it('should create floors and walls for each room', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'kitchen', name: 'Kitchen', x: 0, z: 0, width: 3, depth: 3, height: 3, type: 'service' as const },
        ],
      },
      topics: [],
    };

    await scene.buildFromCatalog(projectData);

    let floorCount = 0;
    let wallCount = 0;
    scene.getScene().traverse((obj: any) => {
      if (obj.userData?.type === 'floor') floorCount++;
      // 墙角补块（isCornerFill）是渲染层的角部实体填充，不是房间墙本体，不计入墙数。
      if (obj.userData?.type === 'wall' && !obj.userData?.isCornerFill) wallCount++;
    });
    expect(floorCount).toBe(1);
    expect(wallCount).toBe(4);
  });

  it('builds walls from scene elements when provided', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'a', name: 'A', x: 0, z: 0, width: 4, depth: 3, height: 3, type: 'public' as const },
        ],
        sceneElements: [
          { type: 'wall' as const, id: 'wall:0', x1: -2, z1: -1.5, x2: 2, z2: -1.5, thickness: 0.12, line_datum: 'centerline' as const },
          { type: 'wall' as const, id: 'wall:1', x1: -2, z1: 1.5, x2: 2, z2: 1.5, thickness: 0.12, line_datum: 'centerline' as const },
        ],
      },
      topics: [],
    };

    await scene.buildFromCatalog(projectData);

    let wallCount = 0;
    scene.getScene().traverse((obj: any) => {
      if (obj.userData?.type === 'wall') wallCount++;
    });
    expect(wallCount).toBe(2);
  });

  it('renders curtain_run as a single continuous mesh', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const projectData = {
      house: {
        rooms: [],
        sceneElements: [
          {
            type: 'curtain_run' as const,
            id: 'curtain:rounded',
            points: [
              { x: 0, z: 0 },
              { x: 5, z: 0, radius: 1 },
              { x: 5, z: 5 },
            ],
            height: 2.8,
          },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);
    let curtainCount = 0;
    scene.getScene().traverse((obj: any) => {
      if (obj.userData?.type === 'curtain_run') curtainCount++;
    });
    expect(curtainCount).toBe(1);
  });

  it('uses data-driven open/privacy/blackout variants and synchronizes a room', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const curtain = (id: string, room: string, z: number) => ({
      type: 'curtain' as const,
      id,
      room,
      kind: 'sheer_blackout' as const,
      points: [{ x: 0, z }, { x: 2, z }],
      height: 2.8,
    });

    await scene.buildFromCatalog({
      house: {
        rooms: [],
        sceneElements: [
          curtain('curtain_master_west', 'master_bedroom', 0),
          curtain('curtain_master_south', 'master_bedroom', 1),
          curtain('curtain_living_south', 'living_dining', 2),
        ],
      },
      topics: [],
    });

    const visibility = () => {
      const variants = new Map<string, boolean>();
      scene.getScene().traverse((obj: any) => {
        if (obj.userData?.curtainId === 'curtain_master_west') variants.set(`${obj.userData.layer}:${obj.userData.variant}`, obj.visible);
      });
      return Object.fromEntries(variants);
    };

    expect(scene.getCurtainState('curtain_master_west')).toBe('open');
    expect(visibility()).toEqual({
      'sheer:deployed': false,
      'sheer:gathered': false,
      'blackout:deployed': false,
      'blackout:gathered': false,
    });

    scene.setRoomCurtainState('master_bedroom', 'privacy');
    expect(scene.getCurtainState('curtain_master_west')).toBe('privacy');
    expect(scene.getCurtainState('curtain_master_south')).toBe('privacy');
    expect(scene.getCurtainState('curtain_living_south')).toBe('open');
    expect(visibility()).toEqual({
      'sheer:deployed': true,
      'sheer:gathered': false,
      'blackout:deployed': false,
      'blackout:gathered': true,
    });

    scene.setCurtainState('curtain_master_west', 'blackout');
    expect(visibility()).toEqual({
      'sheer:deployed': true,
      'sheer:gathered': false,
      'blackout:deployed': true,
      'blackout:gathered': false,
    });
  });

  it('normalizes blind blackout to privacy and rebuilds without stale curtain entries', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const blind = (id: string) => ({
      type: 'curtain' as const,
      id,
      room: 'master_bath',
      kind: 'blinds' as const,
      points: [{ x: 0, z: 0 }, { x: 2, z: 0 }],
      height: 2.8,
    });
    await scene.buildFromCatalog({ house: { rooms: [], sceneElements: [blind('blind-old')] }, topics: [] });
    const visibility = () => {
      const variants = new Map<string, boolean>();
      scene.getScene().traverse((obj: any) => {
        if (obj.userData?.curtainId === 'blind-old') variants.set(obj.userData.variant, obj.visible);
      });
      return Object.fromEntries(variants);
    };
    expect(visibility()).toEqual({ deployed: false, gathered: false });

    scene.setCurtainState('blind-old', 'blackout');
    expect(scene.getCurtainState('blind-old')).toBe('privacy');
    expect(visibility()).toEqual({ deployed: true, gathered: false });

    await scene.buildFromCatalog({ house: { rooms: [], sceneElements: [blind('blind-new')] }, topics: [] });
    expect(scene.getCurtainState('blind-old')).toBeUndefined();
    expect(scene.getCurtainState('blind-new')).toBe('open');
  });

  // 命名契约：与 shared/curtain-projection.ts 的 expectedVisibleCurtainNodes 严格一致
  describe('curtain node naming contract (shared/curtain-projection)', () => {
    const makeScene = () => new HouseScene({ addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement);
    const curtainEl = (id: string, room: string, kind: 'sheer_blackout' | 'blinds', z: number) => ({
      type: 'curtain' as const,
      id,
      room,
      kind,
      points: [{ x: 0, z }, { x: 2, z }],
      height: 2.8,
    });
    const buildWith = async (elements: ReturnType<typeof curtainEl>[]) => {
      const scene = makeScene();
      await scene.buildFromCatalog({ house: { rooms: [], sceneElements: elements }, topics: [] });
      return scene;
    };
    const curtainMeshes = (scene: HouseScene) => {
      const meshes: any[] = [];
      scene.getScene().traverse((obj: any) => {
        if (obj.userData?.type === 'curtain') meshes.push(obj);
      });
      return meshes;
    };
    const visibleNodeIds = (scene: HouseScene, curtainId: string) =>
      curtainMeshes(scene)
        .filter((m) => m.userData.curtainId === curtainId && m.visible)
        .map((m) => m.userData.objectId)
        .sort();

    it('sheer_blackout: gathered segments are :left/:right unique and metadata is complete', async () => {
      const scene = await buildWith([curtainEl('curtain_a', 'master_bedroom', 'sheer_blackout', 0)]);
      const meshes = curtainMeshes(scene).filter((m) => m.userData.curtainId === 'curtain_a');
      const ids = meshes.map((m) => m.userData.objectId);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.sort()).toEqual([
        'curtain_a:blackout:deployed',
        'curtain_a:blackout:gathered:left',
        'curtain_a:blackout:gathered:right',
        'curtain_a:sheer:deployed',
        'curtain_a:sheer:gathered:left',
        'curtain_a:sheer:gathered:right',
      ]);
      for (const mesh of meshes) {
        expect(mesh.userData.roomId).toBe('master_bedroom');
        expect(mesh.userData.curtainId).toBe('curtain_a');
        expect(['sheer', 'blackout']).toContain(mesh.userData.layer);
        expect(['deployed', 'gathered']).toContain(mesh.userData.variant);
        if (mesh.userData.variant === 'gathered') expect(['left', 'right']).toContain(mesh.userData.segment);
        else expect(mesh.userData.segment).toBeNull();
      }
    });

    it.each(['open', 'privacy', 'blackout'] as const)('sheer_blackout %s: visible set equals expectedVisibleCurtainNodes', async (state) => {
      const scene = await buildWith([curtainEl('curtain_a', 'master_bedroom', 'sheer_blackout', 0)]);
      scene.setCurtainState('curtain_a', state);
      expect(visibleNodeIds(scene, 'curtain_a'))
        .toEqual([...expectedVisibleCurtainNodes('curtain_a', 'sheer_blackout', state)].sort());
    });

    it.each(['open', 'privacy', 'blackout'] as const)('blinds %s: visible set equals expectedVisibleCurtainNodes (blackout normalizes to privacy)', async (state) => {
      const scene = await buildWith([curtainEl('blind_a', 'master_bath', 'blinds', 0)]);
      scene.setCurtainState('blind_a', state);
      const normalized = state === 'blackout' ? 'privacy' : state;
      expect(visibleNodeIds(scene, 'blind_a'))
        .toEqual([...expectedVisibleCurtainNodes('blind_a', 'blinds', normalized)].sort());
      // blinds gathered 无左右分段且恒隐藏，但 objectId 仍唯一
      const meshes = curtainMeshes(scene).filter((m) => m.userData.curtainId === 'blind_a');
      const ids = meshes.map((m) => m.userData.objectId);
      expect(new Set(ids).size).toBe(ids.length);
      const gathered = meshes.find((m) => m.userData.variant === 'gathered');
      expect(gathered.userData.objectId).toBe('blind_a:blinds:gathered');
      expect(gathered.userData.segment).toBeNull();
      expect(gathered.visible).toBe(false);
    });

    it('same-room curtains (e.g. master bedroom pair) export under the same room state', async () => {
      const scene = await buildWith([
        curtainEl('curtain_master_west', 'master_bedroom', 'sheer_blackout', 0),
        curtainEl('curtain_master_south', 'master_bedroom', 'sheer_blackout', 1),
      ]);
      scene.setRoomCurtainState('master_bedroom', 'privacy');
      for (const id of ['curtain_master_west', 'curtain_master_south']) {
        expect(visibleNodeIds(scene, id))
          .toEqual([...expectedVisibleCurtainNodes(id, 'sheer_blackout', 'privacy')].sort());
      }
      // 整场景导出集合无重名
      const ids = curtainMeshes(scene).filter((m) => m.visible).map((m) => m.userData.objectId);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });

  it('uses single objectId for curtain_run mesh', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const projectData = {
      house: {
        rooms: [],
        sceneElements: [
          {
            type: 'curtain_run' as const,
            id: 'curtain:west',
            points: [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 2 }],
            height: 2.8,
          },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);
    let objectId: string | undefined;
    scene.getScene().traverse((obj: any) => {
      if (obj.userData?.type === 'curtain_run') objectId = obj.userData.objectId;
    });
    expect(objectId).toBe('curtain:west');
  });

  it('renders closed curtain_run as a single mesh with a hole', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const projectData = {
      house: {
        rooms: [],
        sceneElements: [
          {
            type: 'curtain_run' as const,
            id: 'curtain:closed',
            closed: true,
            points: [
              { x: 0, z: 0 },
              { x: 3, z: 0, radius: 0.5 },
              { x: 3, z: 3 },
              { x: 0, z: 3 },
            ],
            height: 2.8,
          },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);
    let curtainCount = 0;
    let shape: any = null;
    scene.getScene().traverse((obj: any) => {
      if (obj.userData?.type === 'curtain_run') {
        curtainCount++;
        shape = obj.geometry?.parameters?.shapes;
      }
    });
    expect(curtainCount).toBe(1);
    expect(shape?.holes?.length).toBe(1);
  });

  it('builds correct ribbon boundary for straight curtain_run', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const projectData = {
      house: {
        rooms: [],
        sceneElements: [
          {
            type: 'curtain_run' as const,
            id: 'curtain:straight',
            points: [{ x: 0, z: 0 }, { x: 4, z: 0 }],
            height: 2.8,
          },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);
    let shape: any = null;
    scene.getScene().traverse((obj: any) => {
      if (obj.userData?.type === 'curtain_run') {
        shape = obj.geometry?.parameters?.shapes;
      }
    });
    expect(shape).not.toBeNull();
    const offset = GLASS_THICKNESS / 2;
    const outline = (shape.extractPoints(1).shape as Array<{ x: number; y: number }>)
      .map((p) => ({ x: +p.x.toFixed(4), y: +p.y.toFixed(4) }));
    const o = +offset.toFixed(4);
    expect(outline).toEqual([
      { x: 0, y: o },
      { x: 4, y: o },
      { x: 4, y: -o },
      { x: 0, y: -o },
      { x: 0, y: o },
    ]);
  });

  it('rounded curtain_run produces more boundary points than straight one', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const projectData = {
      house: {
        rooms: [],
        sceneElements: [
          {
            type: 'curtain_run' as const,
            id: 'curtain:rounded',
            points: [
              { x: 0, z: 0 },
              { x: 5, z: 0, radius: 1 },
              { x: 5, z: 5 },
            ],
            height: 2.8,
          },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);
    const outlineLen = (s: any): number => {
      let sh: any = null;
      s.getScene().traverse((obj: any) => {
        if (obj.userData?.type === 'curtain_run') sh = obj.geometry?.parameters?.shapes;
      });
      expect(sh).not.toBeNull();
      return (sh.extractPoints(1).shape as unknown[]).length;
    };
    const roundedLen = outlineLen(scene);

    const straightScene = new HouseScene(canvas);
    await straightScene.buildFromCatalog({
      house: {
        rooms: [],
        sceneElements: [
          { type: 'curtain_run' as const, id: 'curtain:straight', points: [{ x: 0, z: 0 }, { x: 5, z: 0 }], height: 2.8 },
        ],
      },
      topics: [],
    });
    const straightLen = outlineLen(straightScene);

    expect(roundedLen).toBeGreaterThan(8);
    expect(roundedLen).toBeGreaterThan(straightLen);
  });

  it('curtain_run applies scale-y-flip to preserve overlay z', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const projectData = {
      house: {
        rooms: [],
        sceneElements: [
          {
            type: 'curtain_run' as const,
            id: 'curtain:z-sign',
            closed: false,
            points: [{ x: 0, z: 0 }, { x: 0, z: 5 }],
            height: 3,
          },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);
    let mesh: any;
    scene.getScene().traverse((obj: any) => {
      if (obj.userData?.type === 'curtain_run') mesh = obj;
    });
    expect(mesh).toBeDefined();
    expect(mesh.rotation.x).toBeCloseTo(-Math.PI / 2, 5);
    expect(mesh.scale.y).toBeCloseTo(-1, 5);
  });

  it('floor_region preserves overlay z without an extra scale-y flip', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const projectData = {
      house: {
        rooms: [],
        sceneElements: [
          {
            type: 'floor_region' as const,
            id: 'floor:z-sign',
            points: [
              { x: 0, z: 0 },
              { x: 2, z: 0 },
              { x: 2, z: 2 },
              { x: 0, z: 2 },
            ],
          },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);
    let mesh: any;
    scene.getScene().traverse((obj: any) => {
      if (obj.userData?.type === 'floor_region') mesh = obj;
    });
    expect(mesh).toBeDefined();
    expect(mesh.rotation.x).toBeCloseTo(-Math.PI / 2, 5);
    expect(mesh.scale.y).toBeCloseTo(1, 5);
  });

  it('renders a shared wall once between adjacent rooms', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'a', name: 'A', x: -2.5, z: 0, width: 3, depth: 4, height: 3, type: 'public' as const },
          { id: 'b', name: 'B', x: 2.5, z: 0, width: 3, depth: 4, height: 3, type: 'public' as const },
        ],
        // A single shared wall segment between the two rooms.
        sceneElements: [{ type: 'wall' as const, id: 'wall:shared', x1: 0, z1: -2, x2: 0, z2: 2, thickness: 0.12, line_datum: 'centerline' as const }],
      },
      topics: [],
    };

    await scene.buildFromCatalog(projectData);

    let wallCount = 0;
    scene.getScene().traverse((obj: any) => {
      if (obj.userData?.type === 'wall') wallCount++;
    });
    expect(wallCount).toBe(1);
  });

  it('refreshes shared sliding door geometry without duplicate groups', async () => {
    const scene = new HouseScene({ addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement);
    const element = { type: 'sliding_door_run' as const, id: 'door:test', points: [{ x: 0, z: 0 }, { x: 3, z: 0 }], height: 2.1, open: true };
    await scene.buildFromCatalog({ house: { rooms: [], sceneElements: [element] }, topics: [] });
    const count = () => {
      let result = 0;
      scene.getScene().traverse((object: any) => { if (object.userData?.type === 'sliding_door_run') result++; });
      return result;
    };
    expect(count()).toBe(1);
    scene.refreshSlidingDoor({ ...element, open: false });
    expect(count()).toBe(1);
    let refreshed = false;
    contentRoot(scene).traverse((object: any) => { if (object.name === 'sliding_door:door:test') refreshed = true; });
    expect(refreshed).toBe(true);
  });

  it('should render platform from catalog', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'living_room', name: 'Living', x: 0, z: 0, width: 5, depth: 4, height: 3, type: 'public' as const },
        ],
        platform: { id: 'west_platform', name: 'West Platform', x: -3, z: 0, width: 2, depth: 1.5, height: 3, type: 'service' as const },
      },
      topics: [],
    };

    await scene.buildFromCatalog(projectData);
    expect(scene.rooms['west_platform']).toBeDefined();
    expect(scene.rooms['west_platform'].name).toBe('West Platform');
    expect(contentRoot(scene).children.some((obj: any) => obj.userData?.objectId === 'platform_boundary')).toBe(false);
    expect(scene.getViewOnlyRoot().children.some((obj: any) => obj.userData?.objectId === 'platform_boundary')).toBe(true);

    let platformCount = 0;
    scene.getScene().traverse((obj: any) => {
      if (obj.userData?.type === 'platform') platformCount++;
    });
    expect(platformCount).toBe(1); // platform mesh only, no debug frame
  });

  it('should register object click callback', () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const cb = vi.fn();
    scene.setOnObjectClick(cb);
    expect(cb).not.toHaveBeenCalled();
  });

  it('should highlight object by id', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'test_room', name: 'Test', x: 0, z: 0, width: 3, depth: 3, height: 3, type: 'public' as const },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);
    expect(() => scene.highlightObject('test_room')).not.toThrow();
  });

  it('should set camera target to room', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'test_room', name: 'Test', x: 5, z: 5, width: 3, depth: 3, height: 3, type: 'public' as const },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);
    expect(() => scene.setCameraTarget('test_room')).not.toThrow();

    scene.frameTopDown(0, 10, 0, 10);
    scene.setCameraTarget('test_room');
    expect((scene.activeCamera as THREE.OrthographicCamera).isOrthographicCamera).toBe(true);
    expect(scene.activeCamera.position.x).toBeCloseTo(5);
    expect(scene.activeCamera.position.z).toBeCloseTo(5);
  });

  it('targets HVAC equipment through the entity index after batching removes the source mesh', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.rooms = {};
    scene.scene = new THREE.Scene();
    scene.topicGroup = new THREE.Group();
    scene.cameraAnimator = { animateTo: vi.fn() };
    scene.requestRender = vi.fn();
    const equipment = new THREE.Mesh(new THREE.BoxGeometry(0.634, 0.404, 0.4), new THREE.MeshBasicMaterial());
    equipment.position.set(6.6, 0.252, -0.75);
    equipment.updateWorldMatrix(true, false);
    scene.hvacEntityIndex = { all: new Map([['hvac:A2:anchor:outdoor_a2', equipment]]), equipment: new Map(), terminals: new Map() };

    scene.setCameraTarget('hvac:A2:anchor:outdoor_a2');

    expect(scene.cameraAnimator.animateTo).toHaveBeenCalledWith(
      expect.objectContaining({ x: 10.6, y: 4.252, z: 3.25 }),
      expect.objectContaining({ x: 6.6, y: 0.252, z: -0.75 }),
      500,
    );
  });

  it('targets a batched instance through batchUserData when no entity index entry exists', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.rooms = {};
    scene.scene = new THREE.Scene();
    scene.topicGroup = new THREE.Group();
    scene.cameraAnimator = { animateTo: vi.fn() };
    scene.requestRender = vi.fn();
    scene.hvacEntityIndex = { all: new Map(), equipment: new Map(), terminals: new Map() };
    const batch = new THREE.BatchedMesh(1, 1, 1);
    batch.userData.batchUserData = new Map([[0, { objectId: 'plumbing:probe' }]]);
    (batch as any).getMatrixAt = vi.fn((_id: number, matrix: THREE.Matrix4) => matrix.makeTranslation(1, 2, 3));
    (batch as any).getVisibleAt = vi.fn(() => true);
    scene.scene.add(batch);

    scene.setCameraTarget('plumbing:probe');

    expect(scene.cameraAnimator.animateTo).toHaveBeenCalledWith(
      expect.objectContaining({ x: 5, y: 6, z: 7 }),
      expect.objectContaining({ x: 1, y: 2, z: 3 }),
      500,
    );
  });

  it('labels pump reserve envelopes and keeps the label in the MEP inspection layer', () => {
    const ctx = {
      fillStyle: '', strokeStyle: '', lineWidth: 0, font: '',
      fillRect: vi.fn(), strokeRect: vi.fn(), fillText: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    try {
      const scene = Object.create(HouseScene.prototype) as any;
      scene.rooms = { kitchen: { name: '厨房' } };
      const root = new THREE.Group();
      root.userData = { inspectionLayer: 'pump-reserve' };
      root.visible = false;
      const wire = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.25), new THREE.MeshBasicMaterial());
      (wire as any).isMesh = true;
      wire.userData = { inspectionLayer: 'pump-reserve' };
      root.add(wire);
      (scene as any).ensurePumpReserveLabel(root);
      const label = root.getObjectByName('pump-reserve-label') as any;
      expect(label).toBeDefined();
      expect(label.userData).toMatchObject({ inspectionLayer: 'pump-reserve', reserveLabel: true });
      expect((wire.material as THREE.MeshBasicMaterial).depthTest).toBe(false);

      scene.infrastructureMeshes = [root];
      scene.mepRenderer = { setVisible: vi.fn() };
      scene.batcher = { setUnitVisible: vi.fn() };
      scene.requestRender = vi.fn();
      scene.setMepCoordinationVisible(true);
      expect(label.visible).toBe(true);
      scene.setMepCoordinationVisible(false);
      expect(label.visible).toBe(false);
      expect((scene as any).objectDisplayName('plumbing:pump_booster_reserve', 'plumbing', 'kitchen', 'pump_reserve')).toContain('增压泵预留位');
    } finally {
      getContext.mockRestore();
    }
  });

  it('should render without throwing', () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    expect(() => scene.render()).not.toThrow();
  });

  it('raycastFromScreenCenter with hoverableOnly skips non-hoverable objects', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'test_room', name: 'Test', x: 0, z: 0, width: 3, depth: 3, height: 3, type: 'public' as const },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);

    // Mock the raycaster to return a non-hoverable floor first, then a wall
    const mockedThree = await import('three');
    const originalRaycaster = mockedThree.Raycaster;
    const originalSceneRaycaster = (scene as any).raycaster;
    (mockedThree as any).Raycaster = class {
      setFromCamera() {}
      intersectObjects() {
        return [
          { object: { userData: { objectId: 'floor:test_room', type: 'floor', roomId: 'test_room', hoverable: false } } },
          { object: { userData: { objectId: 'wall:test_room:north', type: 'wall', roomId: 'test_room' } } },
        ];
      }
    };
    (scene as any).raycaster = new (mockedThree as any).Raycaster();

    try {
      const withoutFilter = scene.raycastFromScreenCenter();
      expect(withoutFilter?.objectId).toBe('floor:test_room');

      const withFilter = scene.raycastFromScreenCenter({ hoverableOnly: true });
      expect(withFilter?.objectId).toBe('wall:test_room:north');
    } finally {
      (mockedThree as any).Raycaster = originalRaycaster;
      (scene as any).raycaster = originalSceneRaycaster;
    }
  });

  it('prioritizes lighting fixtures over ceiling hits on the same ray', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const originalSceneRaycaster = (scene as any).raycaster;
    (scene as any).raycaster = {
      setFromCamera() {},
      intersectObjects() {
        return [
          { object: { userData: { objectId: 'ceiling:ceiling_living', type: 'ceiling_zone_solid', roomId: 'living' } } },
          { object: { userData: { objectId: 'electrical:light_corridor_1', type: 'lighting_fixture', fixtureType: 'downlight', roomId: 'corridor' } } },
        ];
      },
    } as any;

    try {
      const target = scene.raycastFromScreenCenter({ hoverableOnly: true });
      expect(target?.objectId).toBe('electrical:light_corridor_1');
      expect(target?.name).toContain('筒灯');
    } finally {
      (scene as any).raycaster = originalSceneRaycaster;
    }
  });

  it('prioritizes MEP routes over ceiling hits only in coordination overview', () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const originalRaycaster = (scene as any).raycaster;
    (scene as any).raycaster = {
      setFromCamera() {},
      intersectObjects() {
        return [
          { object: { userData: { objectId: 'ceiling:living_dining', type: 'ceiling_zone_solid', roomId: 'living_dining' } } },
          { object: { userData: {
            objectId: 'mep:route:strong-ac-master', type: 'mep_coordination_route', routeId: 'strong-ac-master',
            status: 'confirmed', layer: 'strong_power', points: [{ x: 1, y: 2.4, z: 2 }],
            endpointMeta: { from: { ref: 'electrical:ac-master' }, to: { ref: 'electrical:socket-ac' } },
          } } },
        ];
      },
    } as any;
    try {
      // Normal mode keeps the legacy priority: ordinary building geometry beats ceiling.
      (scene as any).raycaster.intersectObjects = () => [
        { object: { userData: { objectId: 'ceiling:living_dining', type: 'ceiling_zone_solid', roomId: 'living_dining' } } },
        { object: { userData: { objectId: 'floor:living_dining', type: 'floor', roomId: 'living_dining' } } },
      ];
      expect(scene.raycastFromScreenCenter()?.objectId).toBe('floor:living_dining');
      (scene as any).raycaster.intersectObjects = () => [
        { object: { userData: { objectId: 'ceiling:living_dining', type: 'ceiling_zone_solid', roomId: 'living_dining' } } },
        { object: { userData: { objectId: 'hvac:A2:terminal:return_living', type: 'hvac_terminal', roomId: 'living_dining', status: 'confirmed' } } },
        { object: { userData: {
          objectId: 'mep:route:strong-ac-master', type: 'mep_coordination_route', routeId: 'strong-ac-master',
          status: 'confirmed', layer: 'strong_power', points: [{ x: 1, y: 2.4, z: 2 }],
          endpointMeta: { from: { ref: 'electrical:ac-master' }, to: { ref: 'electrical:socket-ac' } },
        } } },
      ];
      (scene as any).mepOverviewState = { };
      const target = scene.raycastFromScreenCenter({ hoverableOnly: true });
      expect(target?.objectId).toBe('mep:route:strong-ac-master');
      expect(target?.mep).toMatchObject({
        routeId: 'strong-ac-master',
        status: 'confirmed',
        from: 'electrical:ac-master',
        to: 'electrical:socket-ac',
        points: [{ x: 1, y: 2.4, z: 2 }],
      });
    } finally {
      (scene as any).raycaster = originalRaycaster;
    }
  });

  it('指着实心吊顶读到吊顶：腔里的空调设备不算命中，协调层把吊顶降成半透明后腔内可拾取', () => {
    // 2026-12-26 业主裁定：默认只关心吊顶怎么走，空调内机、管线打开图层再关心。
    // three 的射线求交不看 visible，旧口径下指着实心吊顶提示的是腔里的空调设备。
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const originalRaycaster = (scene as any).raycaster;
    const hit = (objectId: string, type: string, distance: number, material: Record<string, unknown> = {}, parent: { visible: boolean } | null = null) => ({
      object: {
        isMesh: true, visible: true, parent,
        material: { transparent: false, opacity: 1, depthTest: true, ...material },
        userData: { objectId, type, roomId: 'living_dining' },
      },
      distance,
      point: { x: 0, y: 0, z: -distance },
    });
    const coordination = { visible: false };
    const slab = hit('ceiling:ceiling_living', 'ceiling_zone_solid', 1.0);
    const envelope = hit('hvac:A2:unit:ac_living', 'hvac_unit_envelope', 0.5, { transparent: true, opacity: 0.6 }, coordination);
    const socket = hit('electrical:sock_living_ac', 'electrical', 1.05);
    (scene as any).raycaster = { setFromCamera() {}, intersectObjects: () => [envelope, slab, socket] };

    try {
      expect(scene.raycastFromScreenCenter({ hoverableOnly: true })?.objectId).toBe('ceiling:ceiling_living');
      // 暖通协调层：吊顶降到 0.22、内机包络可见——腔内构件回到可拾取范围。
      slab.object.material.transparent = true;
      slab.object.material.opacity = 0.22;
      coordination.visible = true;
      expect(scene.raycastFromScreenCenter({ hoverableOnly: true })?.objectId).toBe('hvac:A2:unit:ac_living');
    } finally {
      (scene as any).raycaster = originalRaycaster;
    }
  });

  it('shows object-first hover name for floor', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'master_bedroom', name: '主卧', x: 0, z: 0, width: 4, depth: 4, height: 3, type: 'private' as const },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);

    const mockedThree = await import('three');
    const originalRaycaster = mockedThree.Raycaster;
    const originalSceneRaycaster = (scene as any).raycaster;
    (mockedThree as any).Raycaster = class {
      setFromCamera() {}
      intersectObjects() {
        return [
          { object: { userData: { objectId: 'floor:master_bedroom', type: 'floor', roomId: 'master_bedroom' } } },
        ];
      }
    };
    (scene as any).raycaster = new (mockedThree as any).Raycaster();

    try {
      const result = scene.raycastFromScreenCenter();
      expect(result?.name).toBe('主卧地面');
      expect(result?.objectId).toBe('floor:master_bedroom');
      expect(result?.type).toBe('floor');
    } finally {
      (mockedThree as any).Raycaster = originalRaycaster;
      (scene as any).raycaster = originalSceneRaycaster;
    }
  });

  it('tags floor meshes with floor objectId', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const projectData = {
      house: {
        rooms: [
          { id: 'master_bedroom', name: 'Master Bedroom', x: 0, z: 0, width: 4, depth: 4, height: 3, type: 'private' as const },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);

    let found = false;
    scene.getScene().traverse((obj: any) => {
      if (obj.userData?.type === 'floor' && obj.userData?.objectId === 'floor:master_bedroom') {
        found = true;
      }
    });
    expect(found).toBe(true);
  });

  it('shows wall hover name with direction', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'master_bedroom', name: '主卧', x: 0, z: 0, width: 4, depth: 4, height: 3, type: 'private' as const },
        ],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);

    const mockedThree = await import('three');
    const originalRaycaster = mockedThree.Raycaster;
    const originalSceneRaycaster = (scene as any).raycaster;
    (mockedThree as any).Raycaster = class {
      setFromCamera() {}
      intersectObjects() {
        return [
          { object: { userData: { objectId: 'wall:master_bedroom:north', type: 'wall', roomId: 'master_bedroom' } } },
        ];
      }
    };
    (scene as any).raycaster = new (mockedThree as any).Raycaster();

    try {
      const result = scene.raycastFromScreenCenter();
      expect(result?.name).toBe('主卧北墙');
      expect(result?.objectId).toBe('wall:master_bedroom:north');
      expect(result?.type).toBe('wall');
    } finally {
      (mockedThree as any).Raycaster = originalRaycaster;
      (scene as any).raycaster = originalSceneRaycaster;
    }
  });

  it('shows readable platform hover name', async () => {
    const canvas = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);

    const projectData = {
      house: {
        rooms: [
          { id: 'living_room', name: 'Living', x: 0, z: 0, width: 5, depth: 4, height: 3, type: 'public' as const },
        ],
        platform: { id: 'west_platform', name: '西设备平台', x: -3, z: 0, width: 2, depth: 1.5, height: 3, type: 'service' as const },
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData);

    const mockedThree = await import('three');
    const originalRaycaster = mockedThree.Raycaster;
    const originalSceneRaycaster = (scene as any).raycaster;
    (mockedThree as any).Raycaster = class {
      setFromCamera() {}
      intersectObjects() {
        return [
          { object: { userData: { objectId: 'platform_boundary', type: 'platform', roomId: 'west_platform' } } },
        ];
      }
    };
    (scene as any).raycaster = new (mockedThree as any).Raycaster();

    try {
      const result = scene.raycastFromScreenCenter();
      expect(result?.name).toBe('西设备平台');
      expect(result?.objectId).toBe('platform_boundary');
      expect(result?.type).toBe('platform');
    } finally {
      (mockedThree as any).Raycaster = originalRaycaster;
      (scene as any).raycaster = originalSceneRaycaster;
    }
  });

  it('projects wall-referenced infrastructure points onto the authored side of the nearest wall segment', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    await scene.buildFromCatalog({
      house: {
        rooms: [],
        sceneElements: [
          { type: 'wall' as const, id: 'wall:vertical', x1: 2, z1: -1, x2: 2, z2: 3, line_datum: 'centerline' as const, thickness: 0.12 },
          { type: 'wall' as const, id: 'w_mbath_south', x1: 0, z1: 3.26, x2: 2.6, z2: 3.26, line_datum: 'centerline' as const, thickness: 0.12 },
        ],
      },
      topics: [],
    });

    // along 起算 = 墙段起点顶点沿折线累计（issue #98 S1 唯一定位来源；x/z 只是断言字段）。
    // wall:vertical 自 (2,-1) 到 (2,3)；w_mbath_south 自 (0,3.26) 到 (2.6,3.26)。
    scene.placeInfrastructureFixtures(
      [
        { id: 'switch-1', room: 'room', type: 'switch', x: 0, z: 1.5, along: 2.5, height: 1.2, wall: 'wall:vertical', wallSide: 'west' },
        { id: 'switch-west', room: 'room', type: 'switch', x: 2, z: 0.5, along: 1.5, height: 1.2, wall: 'wall:vertical', wallSide: 'west' },
        { id: 'switch-east', room: 'room', type: 'switch', x: 2, z: 2.5, along: 3.5, height: 1.2, wall: 'wall:vertical', wallSide: 'east' },
        { id: 'switch-mbath-north', room: 'room', type: 'switch', x: 1, z: 3.21, along: 1, height: 1.2, wall: 'w_mbath_south', wallSide: 'north' },
        { id: 'switch-mbath-south', room: 'room', type: 'switch', x: 2, z: 3.31, along: 2, height: 1.2, wall: 'w_mbath_south', wallSide: 'south' },
      ],
      [{ id: 'faucet-1', room: 'room', type: 'faucet', x: 2, z: 2, along: 3, height: 1.0, wall: 'wall:vertical', wallSide: 'west' }],
    );

    const getModel = (objectId: string) => scene.getViewOnlyRoot().children.find((object: any) => object.userData?.objectId === objectId) as any;
    const switchModel = getModel('electrical:switch-1');
    const faucetModel = getModel('plumbing:faucet-1');
    const switchWest = getModel('electrical:switch-west');
    const switchEast = getModel('electrical:switch-east');
    const mbathNorth = getModel('electrical:switch-mbath-north');
    const mbathSouth = getModel('electrical:switch-mbath-south');
    const wallOffset = 0.06 + 0.005 + 0.01;
    expect(switchModel.position.x).toBeCloseTo(2 - wallOffset);
    expect(switchModel.position.z).toBeCloseTo(1.5);
    expect(switchModel.rotation.y).toBeCloseTo(-Math.PI / 2);
    expect(switchWest.position.x).toBeLessThan(2);
    expect(switchEast.position.x).toBeGreaterThan(2);
    expect(switchWest.userData).toMatchObject({ fixtureType: 'switch', wallSide: 'west' });
    expect(switchEast.userData).toMatchObject({ fixtureType: 'switch', wallSide: 'east' });
    expect(faucetModel.position.x).toBeCloseTo(2 - 0.06 - 0.005 - 0.01);
    expect(faucetModel.position.z).toBeCloseTo(2);
    expect(mbathNorth.position.z).toBeLessThan(3.26);
    expect(mbathNorth.position.z).toBeCloseTo(3.26 - wallOffset);
    expect(mbathSouth.position.z).toBeGreaterThan(3.26);
    expect(mbathSouth.position.z).toBeCloseTo(3.26 + wallOffset);
  });

  it('keeps exactly one dedicated guest-bath shower across initial build and infrastructure refresh', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const walls = [
      { id: 'w_gbath_east', x1: 7.4005, z1: 1.3575, x2: 7.4005, z2: 4.0975, height: 2.8, thickness: 0.215, line_datum: 'centerline' as const },
      { id: 'w_gbath_west', x1: 5.7554, z1: 1.3575, x2: 5.7554, z2: 4.0975, height: 2.8, thickness: 0.12, line_datum: 'centerline' as const },
      { id: 'w_balc_south', x1: 5.8005, z1: 1.3575, x2: 7.4005, z2: 1.3575, height: 2.8, thickness: 0.255, line_datum: 'centerline' as const },
    ];
    const plumbing = [
      {
        id: 'shower_gbath', room: 'guest_bath', type: 'shower' as const, wall: 'w_gbath_east', wallSide: 'west' as const,
        along: 0.5565, face_offset: 0.14, height: 1.0, water_temp: 'mixed' as const,
        interface: {
          valve_max_width: 0.144, valve_top_max: 1.063, rail_max_width: 0.088,
          handset_side: 'north' as const, handset_reach_max: 0.105, rail_offset: 0,
          platform_width: 0.35, platform_height: 0.022,
          preview_geometry: {
            valve_body_depth: 0.093, valve_body_height: 0.078, rail_diameter: 0.022,
            handset_length: 0.13, handset_rest_height: 1.8625,
            mount_standoff: 0.20, rail_bracket_height: 0.022, platform_depth: 0.093,
            valve_bottom: 0.985, rail_bottom: 1.281, rail_top: 1.95,
          },
        },
      },
      {
        id: 'shower_gbath_cold_inlet', room: 'guest_bath', type: 'shower_inlet' as const,
        along_host: { id: 'shower_gbath', offset: 0.15 }, wallSide: 'west' as const, face_offset: 0.14,
        height: 1.0, water_temp: 'cold' as const,
      },
      { id: 'drain_gbath_shower', room: 'guest_bath', type: 'drain' as const, absolute: true, x: 6.30, z: 2.00, height: 0.02, drain_dn: 50 as const },
    ];
    await scene.buildFromCatalog({
      house: {
        rooms: [{ id: 'guest_bath', name: '客卫', x: 6.57795, z: 2.7275, width: 1.6451, depth: 2.74, height: 2.8, type: 'private' }],
        sceneElements: [
          ...walls.map((wall) => ({ type: 'wall' as const, id: wall.id, x1: wall.x1, z1: wall.z1, x2: wall.x2, z2: wall.z2, thickness: wall.thickness, line_datum: wall.line_datum })),
          {
            id: 'multi_panel_sliding_door_gbath', type: 'multi_panel_sliding_door_run' as const, room: 'guest_bath',
            line_anchor: { wall: 'w_gbath_east', wall_side: 'west' as const, along: 0.9925 },
            start_wall: { wall: 'w_gbath_west', wall_side: 'east' as const },
            end_wall: { wall: 'w_gbath_east', wall_side: 'west' as const },
            panels: 3, height: 2.10, open: true, stack_side: 'east' as const, frame_side: 'south' as const,
            frame_depth: 0.08, leaf_thickness: 0.008, leaf_bottom_gap: 0.005,
            wet_floor_step: {
              height: 0.03, bevel_width: 0.01, north_wall: 'w_balc_south', north_wall_side: 'south' as const,
              plumbing_point_ids: ['drain_gbath_shower'],
            },
          },
          {
            id: 'pipe_box_gbath_riser', type: 'pipe_box' as const, room: 'guest_bath', riser: 'drain_riser_guest_bath',
            pipes: 2 as const, width: 0.41, column_width: 0.865, depth: 0.20, faces: 2 as const, bottom: 0, top: 2.50, pipeDiameterMm: 110,
            wall: 'w_gbath_east', wall_side: 'west' as const, along_start: 0.1275, shower_mount: 'shower_gbath',
            niche: {
              wall: 'w_gbath_east', wall_side: 'west' as const,
              along: {
                north: { host: 'shower_gbath', edge: 'rail_center' as const, offset: 0.084 },
                south: { host: 'multi_panel_sliding_door_gbath', edge: 'door_line' as const, offset: -0.078 },
              },
              bottom: 1.20, height: 0.60, layers: 2 as const, shelf_thickness: 0.01,
            },
          },
        ],
        furnishings: {},
        electrical: [{ id: 'sock_gbath_test', room: 'guest_bath', type: 'socket', absolute: true, x: 6.0, z: 3.0, height: 1.0 }],
        plumbing,
      },
      topics: [],
    });
    const countObject = (objectId: string) => {
      let count = 0;
      scene.getScene().traverse((object: any) => { if (object.userData?.objectId === objectId) count++; });
      return count;
    };
    const countShowers = () => countObject('plumbing:shower_gbath');
    expect(countShowers()).toBe(1);
    expect(countObject('electrical:sock_gbath_test')).toBe(1);
    expect(scene.getPlumbingHeights().heights.get('drain_gbath_shower')).toBeCloseTo(0.055);
    const drainTop = () => {
      const drain = scene.getScene().getObjectByName('plumbing:drain_gbath_shower');
      expect(drain).toBeDefined();
      return new THREE.Box3().setFromObject(drain!).max.y;
    };
    expect(drainTop()).toBeCloseTo(0.055);
    scene.placeInfrastructureFixtures([], plumbing);
    expect(countShowers()).toBe(1);
    expect(countObject('electrical:sock_gbath_test')).toBe(1);
    expect(countObject('plumbing:drain_gbath_shower')).toBe(1);
    expect(drainTop()).toBeCloseTo(scene.getPlumbingHeights().heights.get('drain_gbath_shower')!);
    (scene as any).plumbingHeights = null;
    expect(() => scene.placeInfrastructureFixtures([], plumbing)).toThrow(/PlumbingHeightResolution/);
    expect(() => scene.placeInfrastructureFixtures([], [])).not.toThrow();
  });

  it('hovers infrastructure roots and resolves child mesh hits with readable names', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    await scene.buildFromCatalog({
      house: { rooms: [{ id: 'kitchen', name: '厨房', x: 0, z: 0, width: 4, depth: 4, height: 3, type: 'service' as const }] },
      topics: [],
    });
    scene.placeInfrastructureFixtures(
      [{ id: 'socket-main', room: 'kitchen', type: 'socket', x: 0, z: 0, height: 0.4, absolute: true, wallSide: 'west' }],
      [{ id: 'drain-main', room: 'kitchen', type: 'drain', x: 1, z: 1, height: 0.1, absolute: true }],
    );

    const roots = scene.getViewOnlyRoot().children.filter((child: any) => child.userData?.objectId?.startsWith('electrical:') || child.userData?.objectId?.startsWith('plumbing:')) as any[];
    expect(roots).toHaveLength(2);
    expect(roots.every((root) => root.userData.hoverable === true)).toBe(true);
    expect(roots.map((root) => root.userData.objectId)).toEqual(expect.arrayContaining(['electrical:socket-main', 'plumbing:drain-main']));
    expect(roots.map((root) => root.userData.fixtureType)).toEqual(expect.arrayContaining(['socket', 'drain']));

    const mockedThree = await import('three');
    const originalRaycaster = mockedThree.Raycaster;
    const originalSceneRaycaster = (scene as any).raycaster;
    const childHits = roots.map((root) => ({ object: root.children[0] }));
    (mockedThree as any).Raycaster = class {
      setFromCamera() {}
      intersectObjects() { return childHits; }
    };
    (scene as any).raycaster = new (mockedThree as any).Raycaster();
    try {
      const electrical = scene.raycastFromScreenCenter({ hoverableOnly: true });
      expect(electrical?.objectId).toBe('electrical:socket-main');
      expect(electrical?.name).toContain('厨房');
      expect(electrical?.name).toContain('插座');
      expect(electrical?.name).not.toContain('socket-main');
      expect(electrical?.name).toContain('厨房侧');

      childHits.reverse();
      const plumbing = scene.raycastFromScreenCenter({ hoverableOnly: true });
      expect(plumbing?.objectId).toBe('plumbing:drain-main');
      expect(plumbing?.name).toContain('厨房');
      expect(plumbing?.name).toContain('地漏');
      expect(plumbing?.name).toContain('drain-main');
    } finally {
      (mockedThree as any).Raycaster = originalRaycaster;
      (scene as any).raycaster = originalSceneRaycaster;
    }
  });

  it('keeps authored coordinates for absolute points and fails closed on an unknown wall', async () => {
    // issue #98 S1：墙引用解不出来不再静默按声明坐标落位（sock_weakbox 242mm 的机制根源）——
    // 绝对点位照旧取声明坐标，未知宿主墙的点位不出场景、诊断显形。
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    await scene.buildFromCatalog({ house: { rooms: [] }, topics: [] });
    scene.placeInfrastructureFixtures(
      [
        { id: 'socket-1', room: 'room', type: 'socket', x: 1, z: 2, height: 0.4, absolute: true },
        { id: 'socket-2', room: 'room', type: 'socket', x: 3, z: 4, height: 0.5, wall: 'missing-wall', wallSide: 'west', along: 1 },
      ],
      [],
    );

    const object = scene.getViewOnlyRoot().children.find((child: any) => child.userData?.objectId === 'electrical:socket-1') as any;
    expect({ x: object.position.x, y: object.position.y, z: object.position.z, rotation: object.rotation.y })
      .toEqual({ x: 1, y: 0.4, z: 2, rotation: 0 });
    expect(scene.getViewOnlyRoot().children.find((child: any) => child.userData?.objectId === 'electrical:socket-2')).toBeUndefined();
    expect(scene.getPlacementDiagnostics().some((diagnostic: string) => diagnostic.includes('socket-2'))).toBe(true);
  });

  it('renders strong and weak electrical panels with authored dimensions and metadata', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    await scene.buildFromCatalog({ house: { rooms: [] }, topics: [] });

    scene.placeInfrastructureFixtures([
      { id: 'panel-strong', room: 'living_dining', type: 'strong_panel', x: 13.4, z: 3.6, mount_height: 1.65, body_height: 0.39, width: 0.39, depth: 0.21, status: 'measured', position_status: 'inferred', absolute: true },
      { id: 'panel-weak', room: 'living_dining', type: 'weak_panel', x: 13.4, z: 3.6, mount_height: 0.5, body_height: 0.4, width: 0.4, depth: 0.3, status: 'likely', position_status: 'inferred', absolute: true },
    ], []);

    const roots = scene.getViewOnlyRoot().children.filter((child: any) => child.userData?.type === 'electrical') as any[];
    expect(roots).toHaveLength(2);
    expect(roots.map((root) => root.userData.label)).toEqual(expect.arrayContaining(['强电箱', '弱电箱']));
    expect(roots.map((root) => root.userData.status)).toEqual(expect.arrayContaining(['measured', 'likely']));
    expect(roots.map((root) => root.userData.dimensions)).toEqual(expect.arrayContaining([
      { width: 0.39, depth: 0.21, height: 0.39 },
      { width: 0.4, depth: 0.3, height: 0.4 },
    ]));
    expect(roots.map((root) => root.userData.mount_height)).toEqual([1.65, 0.5]);
    expect(roots.map((root) => root.userData.body_height)).toEqual([0.39, 0.4]);
    expect(roots.every((root) => root.userData.recessed === true && root.userData.developer_reserved === true)).toBe(true);
    expect(roots.map((root) => root.scale.x)).toEqual(expect.arrayContaining([0.65, 0.4 / 0.45]));
    expect(roots.map((root) => root.scale.y)).toEqual(expect.arrayContaining([0.39, 0.4 / 0.75]));
    expect(roots.map((root) => root.position.x)).toEqual([13.4, 13.4]);
    expect(roots.map((root) => root.position.y)).toEqual([1.65 + 0.39 / 2, 0.5 + 0.4 / 2]);
    expect(roots.map((root) => root.position.z)).toEqual([3.6, 3.6]);
  });

  it('reattaches the HVAC root after it is removed by a scene rebuild and exports equipment but not routes', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const projection: any = {
      ceiling: [
        { id: 'indoor_living', room: 'living', type: 'ac_indoor', x: 1, z: 2, height: 2.85 },
        { id: 'indoor_bedroom_1', room: 'bedroom_1', type: 'ac_indoor', x: 2, z: 2, height: 2.85 },
        { id: 'indoor_bedroom_2', room: 'bedroom_2', type: 'ac_indoor', x: 3, z: 2, height: 2.85 },
        { id: 'indoor_bedroom_3', room: 'bedroom_3', type: 'ac_indoor', x: 4, z: 2, height: 2.85 },
        { id: 'indoor_study', room: 'study', type: 'ac_indoor', x: 5, z: 2, height: 2.85 },
      ],
      hvac: {
        status: 'implemented', planId: 'A2',
        diagram: {
          anchors: [
            { id: 'outdoor', status: 'confirmed', system: 'refrigerant', ref: { source: 'outdoor', id: 'outdoor_a2' } },
            ...['living', 'bedroom_1', 'bedroom_2', 'bedroom_3', 'study'].map((id) => ({ id: `indoor_${id}`, status: 'confirmed', system: 'refrigerant', ref: { source: 'ceiling', id: `indoor_${id}` } })),
          ],
          terminals: ['supply_living', 'supply_bedroom_1', 'supply_bedroom_2', 'supply_bedroom_3', 'supply_study'].map((id, index) => ({ id, status: 'confirmed', system: 'supply_air', position: { x: index + 1, y: 2.8, z: 2 } })),
          routes: [{ id: 'trunk', status: 'confirmed', system: 'refrigerant', from: 'outdoor', to: 'indoor_living' }],
          reference_constraints: [{ id: 'reference', status: 'inferred', source: 'survey/doujia-701-20261130/doujia-plan-20261130-sheet1.pdf', uncertainty_m: 0.15, not_for_construction: true, range: { x1: 1, x2: 2, z1: 3, z2: 3.2 }, reference_beam_bottom_y: 2.65, risk: 'test', reason: 'test', survey_confirmation: 'test' }],
        },
      },
    };
    const outdoor = [{ id: 'outdoor_a2', platform: 'west', x: 0, z: 0, direction: 'south', width: 0.9, depth: 0.335, height: 0.7, model: '6HP' }];
    scene.loadHvacProjection(projection, { outdoor, electrical: [], ceiling: projection.ceiling });

    const hvacRoot = scene.getScene().children.find((object: any) => object.name === 'HVAC_DIAGRAM');
    if (hvacRoot) scene.getScene().remove(hvacRoot);
    expect(scene.getScene().children).not.toContain(hvacRoot);

    scene.loadHvacProjection(projection, { outdoor, electrical: [], ceiling: projection.ceiling });
    expect(scene.getScene().children.filter((object: any) => object.name === 'HVAC_DIAGRAM')).toHaveLength(0);
    expect(contentRoot(scene).children.some((object: any) => object.name === 'HVAC_CONFIRMED_ENTITIES')).toBe(true);
    expect(scene.getViewOnlyRoot().children.some((object: any) => object.name === 'HVAC_COORDINATION')).toBe(true);

    const { collectHvacExportContents } = await import('../render/hvac-export-check.js');
    const exportIds = collectHvacExportContents(contentRoot(scene));
    const included = [...exportIds.equipment, ...exportIds.terminals];
    expect(exportIds.equipment.filter((id) => id.includes(':anchor:'))).toHaveLength(6);
    expect(exportIds.terminals.filter((id) => id.includes(':terminal:'))).toHaveLength(5);
    expect(included.some((id) => id.includes(':route:'))).toBe(false);
    expect(included.some((id) => id.includes(':reference:'))).toBe(false);
    expect(scene.getHvacExportStatus()).toMatchObject({ required: true, ready: true, missing: [], terminalCount: 5 });

    const hvacUnits = [...(scene as any).hvacEntityIndex.all.values()].map((unit: THREE.Object3D) => ({
      unit,
      minY: new THREE.Box3().setFromObject(unit).min.y,
    }));
    const highUnits = hvacUnits.filter(({ minY }) => minY >= PLAN_CUT_HEIGHT_Y);
    const lowUnits = hvacUnits.filter(({ minY }) => minY < PLAN_CUT_HEIGHT_Y);
    expect(highUnits.length).toBeGreaterThan(0);
    expect(lowUnits.length).toBeGreaterThan(0);
    const exportBeforePlan = scene.getHvacExportStatus();
    const setUnitVisible = vi.spyOn((scene as any).batcher, 'setUnitVisible');

    scene.frameTopDown(0, 10, 0, 10);
    for (const { unit } of highUnits) {
      expect(unit.visible).toBe(false);
      expect(setUnitVisible).toHaveBeenCalledWith(unit, false);
    }
    for (const { unit } of lowUnits) expect(unit.visible).toBe(true);
    expect(scene.getHvacExportStatus()).toEqual(exportBeforePlan);

    scene.setHvacCoordinationVisible(true);
    for (const { unit } of highUnits) {
      expect(unit.visible).toBe(true);
      expect(setUnitVisible).toHaveBeenCalledWith(unit, true);
    }
    expect(scene.getHvacExportStatus()).toEqual(exportBeforePlan);

    scene.setHvacCoordinationVisible(false);
    for (const { unit } of highUnits) expect(unit.visible).toBe(false);

    (scene as any).mepOverviewState = {};
    (scene as any).syncPlanCutHvacVisibility();
    for (const { unit } of highUnits) expect(unit.visible).toBe(true);
    (scene as any).mepOverviewState = undefined;
    (scene as any).syncPlanCutHvacVisibility();
    for (const { unit } of highUnits) expect(unit.visible).toBe(false);
    expect(scene.getHvacExportStatus()).toEqual(exportBeforePlan);

    scene.setTopDown(false);
    scene.cameraAnimator.update(400);
    for (const { unit } of highUnits) expect(unit.visible).toBe(true);
    expect(scene.getHvacExportStatus()).toEqual(exportBeforePlan);

    scene.frameTopDown(0, 10, 0, 10);
    for (const { unit } of highUnits) expect(unit.visible).toBe(false);
    expect(scene.getHvacExportStatus()).toEqual(exportBeforePlan);
    scene.setTopDown(false);
    scene.cameraAnimator.update(400);
    for (const { unit } of highUnits) expect(unit.visible).toBe(true);
    setUnitVisible.mockRestore();

    scene.clearHvacProjection();
    expect(scene.getHvacExportStatus()).toEqual({
      required: false, ready: true, expected: [], included: [], missing: [], terminalCount: 0,
    });
  });

  it('期望集独立化：部分 anchor 解析失败时 expected 来自 config 派生值而非落场景数（E7）', () => {
    // issue #98 S1（E7）+ 独立评审轮（2026-11-08）：原 `hvacExpectedExportIds = [...index.all.keys()]`
    // 是自产期望集——「场景丢了实体」与「期望里也没有」同时成立，ready 恒真（A §4.1）。改为经
    // expectedHvacExportIds(config+sources) 派生后，必须有一个能区分两种来源的测试：本用例构造
    // 「缺 pointWalls → 沿墙 power anchor 解不出」的失败场景，断言 expected 仍是 config 派生的
    // 3 个 id（旧写法会给 2 个）、missing 恰是那个 anchor、ready=false。回退旧写法本用例即红。
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const projection: any = {
      version: '2.0', lightingFixtures: [], plumbing: [],
      ceiling: [{ id: 'ac_living', room: 'living', type: 'ac_indoor', x: 10, z: 7, height: 2.85 }],
      hvac: {
        status: 'implemented', planId: 'A2',
        diagram: {
          anchors: [
            { id: 'indoor_living', status: 'confirmed', system: 'refrigerant', ref: { source: 'ceiling', id: 'ac_living' } },
            // 沿墙取电点位（wall+along，无绝对 x/z）：调用方不传 pointWalls 时解不出——正是
            // sock_child_ac 的形态（设计文档 A §4.1 探针 P1 的同类场景）。
            { id: 'power_child', status: 'confirmed', system: 'power', ref: { source: 'electrical', id: 'sock_child_ac' } },
          ],
          terminals: [{ id: 'supply_living', status: 'inferred', system: 'supply_air', position: { x: 2, y: 2.5, z: 3 } }],
          routes: [], reference_constraints: [],
        },
      },
      materials: { floor: { default: null, roomOverrides: {} } }, presentation: { curtains: {} },
    };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      scene.rebuildHvacProjection(projection, {
        ceiling: projection.ceiling,
        // wall_side 是 YAML 声明名； ElectricalPoint 的投影字段名是 wallSide（parseElectricalPoints 映射）
        electrical: [{ id: 'sock_child_ac', room: 'bedroom_nw', type: 'socket', wall: 'w_x', wallSide: 'west', along: 0.45, face_offset: -0.06, height: 2.5, count: 1 } as any],
        outdoor: [],
        // 故意不传 pointWalls
      });
    } finally {
      errorSpy.mockRestore();
    }
    const status = scene.getHvacExportStatus();
    // config 派生：2 个 anchor + 1 个 terminal（旧写法只会给落场景的 2 个）
    expect(status.expected.sort()).toEqual([
      'hvac:A2:anchor:indoor_living',
      'hvac:A2:anchor:power_child',
      'hvac:A2:terminal:supply_living',
    ]);
    // 落场景 2 个；丢了的那個必须出现在 missing 里，且 ready=false（旧写法 missing=[]/ready=true）
    expect(status.included.sort()).toEqual(['hvac:A2:anchor:indoor_living', 'hvac:A2:terminal:supply_living']);
    expect(status.missing).toEqual(['hvac:A2:anchor:power_child']);
    expect(status.ready).toBe(false);
    expect(status.required).toBe(true);
    // 失败必须同时经 placementDiagnostics 显形（E7 告警化），不是只丢进 missing 就完
    expect(scene.getPlacementDiagnostics().some((line) => line.includes('power_child') && line.includes('sock_child_ac'))).toBe(true);
  });
});

// ─── 共墙按面给材质（DEC-2026-10-07-R12）──────────────────────────────────
// 墙左右两侧贴邻不同房间时 SceneBuilder 给材质数组，HouseScene 的换色/涂漆只能
// 碰贴邻目标房间的那个侧面槽位——否则会把一个房间的颜色染到共墙另一侧的房间
// （本机制要修的"材质串脸"）。这里直接往 wallMeshes 喂 face-split mesh，
// 不依赖真实几何，专测 userData 分发与 fail-closed 分支。

describe('HouseScene 共墙按面给材质（DEC-2026-10-07-R12）', () => {
  /** mock 的 MockMaterial.color.set 是普通方法，先套 spy 才能断言调用。 */
  function spyColor(mat: any) {
    return vi.spyOn(mat.color, 'set');
  }

  function makeScene(wallFinish: Record<string, string> = {}) {
    const scene = new HouseScene({ addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement);
    const roomMeta = new Map<string, { wall_finish?: string }>();
    for (const [id, finish] of Object.entries(wallFinish)) roomMeta.set(id, { wall_finish: finish });
    (scene as any).roomMeta = roomMeta;
    (scene as any).wallMeshes = [];
    return scene;
  }

  function faceMesh(left: string, right: string, slots: { left: number; right: number } = { left: 4, right: 5 }) {
    const mats = Array.from({ length: 6 }, () => new THREE.MeshStandardMaterial());
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), mats);
    mesh.userData = { type: 'wall', faceRooms: { left, right }, faceSlots: slots };
    return { mesh, mats, spies: mats.map(spyColor) };
  }

  it('setWallColor 只染贴邻目标房间的侧面槽位', () => {
    const scene = makeScene();
    const { mesh, spies } = faceMesh('bedroom_nw', 'guest_bath');
    (scene as any).wallMeshes.push(mesh);

    scene.setWallColor(['guest_bath'], '#ff0000');
    expect(spies[5]).toHaveBeenCalledWith('#ff0000');
    expect(spies[4]).not.toHaveBeenCalled();

    scene.setWallColor(['bedroom_nw'], '#0000ff');
    expect(spies[4]).toHaveBeenCalledWith('#0000ff');
    // 共墙另一侧仍是上一次的颜色，没有被二次覆盖
    expect(spies[5]).toHaveBeenCalledTimes(1);
  });

  it('setPaintColor 跳过 tile 脸，两侧都 paint 时各染各的', () => {
    const scene = makeScene({ guest_bath: 'tile', bedroom_nw: 'paint' });
    const { mesh, spies } = faceMesh('bedroom_nw', 'guest_bath');
    (scene as any).wallMeshes.push(mesh);

    scene.setPaintColor('#00ff00');
    expect(spies[4]).toHaveBeenCalledWith('#00ff00');
    expect(spies[5]).not.toHaveBeenCalled();
  });

  it('单材质墙仍走 roomId 整体匹配', () => {
    const scene = makeScene({ living_dining: 'paint' });
    const mat = new THREE.MeshStandardMaterial();
    const spy = spyColor(mat);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), mat);
    mesh.userData = { type: 'wall', roomId: 'living_dining' };
    (scene as any).wallMeshes.push(mesh);

    scene.setPaintColor('#123456');
    expect(spy).toHaveBeenCalledWith('#123456');
  });

  it('畸形 face 数据 fail-closed：不抛错、不串脸', () => {
    const scene = makeScene({ guest_bath: 'paint', bedroom_nw: 'paint' });
    // faceRooms 缺 faceSlots
    const noSlots = new THREE.Mesh(new THREE.BoxGeometry(), Array.from({ length: 6 }, () => new THREE.MeshStandardMaterial()));
    noSlots.userData = { type: 'wall', faceRooms: { left: 'bedroom_nw', right: 'guest_bath' } };
    const noSlotsSpies = (noSlots.material as any[]).map(spyColor);
    // faceSlots 齐全但 material 不是数组（退化成整段单材质）
    const single = new THREE.MeshStandardMaterial();
    const singleSpy = spyColor(single);
    const notArray = new THREE.Mesh(new THREE.BoxGeometry(), single);
    notArray.userData = { type: 'wall', faceRooms: { left: 'bedroom_nw', right: 'guest_bath' }, faceSlots: { left: 4, right: 5 } };
    (scene as any).wallMeshes.push(noSlots, notArray);

    expect(() => scene.setWallColor(['guest_bath'], '#ff0000')).not.toThrow();
    expect(() => scene.setPaintColor('#00ff00')).not.toThrow();
    // 绝不回退整段单材质：那会把 guest_bath 的颜色染到 bedroom_nw 那一侧
    expect(singleSpy).not.toHaveBeenCalled();
    expect(noSlotsSpies.every((s: any) => !s.mock.calls.length)).toBe(true);
  });
});

// ─── 踢脚线常显条带审计面（DEC-2026-10-28-R02）──────────────────────────────────
describe('HouseScene 踢脚线审计面', () => {
  function mockScene() {
    const scene = Object.create((HouseScene as any).prototype);
    scene.exportRoot = new THREE.Group();
    return scene;
  }
  function skirtMesh(id: string, wall: string, room: string, lengthM: number, height = 0.08) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    mesh.userData = { type: 'skirting_region', objectId: id, wallId: wall, roomId: room, regionId: id, bottom: 0, height, lengthM };
    return mesh;
  }
  function wallMesh(id: string) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    mesh.userData = { type: 'wall', objectId: id };
    return mesh;
  }

  it('声明段齐全时 ready=true，按房汇总总长与面积', () => {
    const scene = mockScene();
    scene.exportRoot.add(wallMesh('w_nw_south'));
    scene.exportRoot.add(wallMesh('w_be_west:0'));
    scene.exportRoot.add(skirtMesh('skirt_a', 'w_nw_south', 'bedroom_nw', 2.1));
    scene.exportRoot.add(skirtMesh('skirt_b', 'w_be_west', 'bedroom_se', 3.15));
    const status = scene.getSkirtingStatus();
    expect(status.required).toBe(true);
    expect(status.ready).toBe(true);
    expect(status.missing).toEqual([]);
    expect(status.totalLengthM).toBeCloseTo(5.25, 3);
    expect(status.totalAreaSqm).toBeCloseTo(5.25 * 0.08, 3);
    expect(status.byRoom.bedroom_nw.lengthM).toBeCloseTo(2.1, 3);
  });

  it('墙引用丢失时 ready=false 并报 missing（墙网格带 :segment 后缀时不误报）', () => {
    const scene = mockScene();
    scene.exportRoot.add(wallMesh('w_be_west:0'));
    scene.exportRoot.add(skirtMesh('skirt_b', 'w_be_west', 'bedroom_se', 3.15));
    scene.exportRoot.add(skirtMesh('skirt_x', 'w_gone', 'study', 1.0));
    const status = scene.getSkirtingStatus();
    expect(status.ready).toBe(false);
    expect(status.missing).toEqual(['w_gone']);
  });
});

// 0xffaa00 经 THREE.Color 归一化后的 r/g/b（mock 与真 three 同口径：hex → 归一化色）。
// 2026-11-04 issue #66 前 emissive 走 mat.emissive.set(0xffaa00)——mock 的 set 收裸值，
// 断言因此写 0xffaa00，那是 mock 简化产物；分层栈统一 emissive.copy(new Color(0xffaa00))，
// 与真 three 的线性工作色一致，材质侧断言随之改为归一化值（合批实例侧本来就是这个形态）。
const HL_ORANGE = { r: 1, g: 0xaa / 255, b: 0 };

// 自装交互审批（2026-11-02）：包级集合高亮的竞态防护。
// 场景：快速连点两个包——旧实现把「当前 emissive」当原色克隆，第二次克隆到的
// 是第一次留下的橙色，恢复后 mesh 永久卡橙。现制：分层栈首层捕获真实原色 +
// 叠加回落（2026-11-04 issue #66 起替代递增令牌，跨系统不互相覆盖的回归在
// 下面「高亮分层叠加」组）。这里用带颜色的 emissive mock（默认 three mock 无颜色状态）。
describe('HouseScene highlightObjects 竞态防护', () => {
  const makeScene = () => new HouseScene({ addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement);

  const emissiveMock = () => ({
    r: 0.1, g: 0.2, b: 0.3,
    set(r: number) { this.r = r; return this; },
    copy(c: { r: number; g: number; b: number }) { this.r = c.r; this.g = c.g; this.b = c.b; return this; },
    clone() { return { r: this.r, g: this.g, b: this.b, set() { return this; }, copy() { return this; } }; },
  });

  // material 断言处统一走 any：THREE.Mesh.material 是 Material | Material[]，
  // emissive 只在 MeshStandardMaterial 上；本组只关心高亮恢复逻辑。
  const meshWithId = (objectId: string): any => {
    const mesh = new THREE.Mesh() as any;
    mesh.userData = {objectId, roomId: 'room_a'};
    mesh.material = {emissive: emissiveMock()};
    return mesh;
  };

  it('快速连点两个包：恢复后回到真实原色，不卡橙', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const mesh = meshWithId('wall_x');
      scene.getScene().add(mesh);
      scene.highlightObjects(['wall_x']);
      expect(mesh.material.emissive.r).toBe(HL_ORANGE.r);
      // 1200ms 内再点一次（竞态窗口）：旧实现会在此刻把橙色当原色
      scene.highlightObjects(['wall_x']);
      vi.runAllTimers();
      expect(mesh.material.emissive.r).toBe(0.1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('门裸 id 高亮覆盖湿区台阶 mesh，结束后恢复原色', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const step = meshWithId('multi_panel_sliding_door_gbath');
      step.userData.type = 'wet_floor_step';
      scene.getScene().add(step);
      scene.highlightObjects(['multi_panel_sliding_door_gbath']);
      expect(step.material.emissive.r).toBe(HL_ORANGE.r);
      vi.runAllTimers();
      expect(step.material.emissive.r).toBe(0.1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('数组材质（墙按 group 分材质）：逐元素高亮与恢复，缺 emissive 的元素跳过不抛', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const mesh = meshWithId('wall_array') as any;
      // 2026-11-02 浏览器实证：墙 mesh 带 6 元素材质数组，mat.emissive 对数组是
      // undefined，.set 抛 TypeError 被 App 静默吞掉 → traverse 中断、后续范围全不
      // 高亮。第三个元素故意缺 emissive，必须被跳过而不是炸掉。
      mesh.material = [
        {emissive: emissiveMock()},
        {emissive: emissiveMock()},
        {emissive: undefined},
      ];
      scene.getScene().add(mesh);
      scene.highlightObjects(['wall_array']);
      expect(mesh.material[0].emissive.r).toBe(HL_ORANGE.r);
      expect(mesh.material[1].emissive.r).toBe(HL_ORANGE.r);
      vi.runAllTimers();
      expect(mesh.material[0].emissive.r).toBe(0.1);
      expect(mesh.material[1].emissive.r).toBe(0.1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('点亮与熄灭都请求渲染（按需门控下不上屏 = 业主看到「点了没反应」）', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const renderSpy = vi.fn();
      scene.setOnRenderRequested(renderSpy);
      const mesh = meshWithId('wall_render');
      scene.getScene().add(mesh);
      scene.highlightObjects(['wall_render']);
      expect(renderSpy).toHaveBeenCalledTimes(1); // 点亮请帧
      vi.runAllTimers();
      expect(renderSpy).toHaveBeenCalledTimes(2); // 熄灭也要请帧，否则画布留残影
    } finally {
      vi.useRealTimers();
    }
  });

  it('共享材质：两个 mesh 同一材质实例时只按材质捕获一次原色，恢复后不卡橙', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      // 2026-11-02 浏览器终验实证：场景 78 个共享材质（同一实例被 8 个 (mesh,slot)
      // 共用）。旧簿记按 mesh 键——第二个 mesh 捕获时 emissive 已被第一个置橙，把橙
      // 当原色存下，恢复写回橙：每次高亮后 340 个元素/55 个材质永久卡橙。簿记单元
      // 必须是材质实例（突变单元），本测试在按 mesh 键的实现下必红。
      const shared = {emissive: emissiveMock()};
      const meshA = new THREE.Mesh() as any;
      meshA.userData = {objectId: 'floor_a', roomId: 'room_a'};
      meshA.material = shared;
      const meshB = new THREE.Mesh() as any;
      meshB.userData = {objectId: 'floor_b', roomId: 'room_a'};
      meshB.material = shared; // 同一实例
      scene.getScene().add(meshA);
      scene.getScene().add(meshB);
      scene.highlightObjects(['floor_a', 'floor_b']);
      expect(shared.emissive.r).toBe(HL_ORANGE.r);
      vi.runAllTimers();
      // 必须回到真实原色 0.1，绝不是第二次捕获到的橙
      expect(shared.emissive.r).toBe(0.1);
      expect(shared.emissive.g).toBe(0.2);
      expect(shared.emissive.b).toBe(0.3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('highlightPoints：合批点位按 batchUserData 反查实例，连点恢复真实原色不卡橙', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      // 真 BatchedMesh 构造要 3-4 参（tsc 查真类型）；mock 不要——as any 绕过
      const batch = new (THREE.BatchedMesh as any)();
      // SceneBatcher 的桥接形态：instanceId → unit/mesh userData
      batch.userData.batchUserData = new Map<number, Record<string, unknown>>([
        [0, {objectId: 'electrical:sock_kitchen_gas'}],
        [1, {objectId: 'electrical:sock_living_ac'}],
      ]);
      // mock 的 setColorAt 收任意 {r,g,b}（真 three 的 Color 构造只收单参数，
      // 多参数写法过不了 tsc——这里用普通对象预置原色）
      batch.setColorAt(0, {r: 0.1, g: 0.2, b: 0.3});
      batch.setColorAt(1, {r: 0.4, g: 0.5, b: 0.6});
      scene.getScene().add(batch);

      scene.highlightPoints(['electrical:sock_kitchen_gas']);
      expect(batch.colorLog.get(0)).toEqual({r: 1, g: 0xaa / 255, b: 0}); // 0xffaa00
      // 未命中的实例不动
      expect(batch.colorLog.get(1)).toEqual({r: 0.4, g: 0.5, b: 0.6});

      // 竞态窗口内再点一次：旧实现会把第一次的橙色当原色，恢复后永久卡橙
      scene.highlightPoints(['electrical:sock_kitchen_gas']);
      vi.runAllTimers();
      // 必须恢复真实原色（不是第一次留下的橙）
      expect(batch.colorLog.get(0)).toEqual({r: 0.1, g: 0.2, b: 0.3});
    } finally {
      vi.useRealTimers();
    }
  });

  it('highlightPoints：空 ids 不动场景', () => {
    const scene = makeScene();
    expect(() => scene.highlightPoints([])).not.toThrow();
  });

  it('高亮结束后令牌与原色清空：下次现场变化重新捕获', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const mesh = meshWithId('wall_x');
      scene.getScene().add(mesh);
      scene.highlightObjects(['wall_x']);
      vi.runAllTimers();
      expect(mesh.material.emissive.r).toBe(0.1);
      // 模拟现场变化：emissive 被别的系统改过，下次高亮应捕获新值为原色
      mesh.material.emissive.r = 0.9;
      scene.highlightObjects(['wall_x']);
      vi.runAllTimers();
      expect(mesh.material.emissive.r).toBe(0.9);
    } finally {
      vi.useRealTimers();
    }
  });
});

// 点位级高亮（自装审批第三步）覆盖补全。2026-11-02 独立审计三项：
// P0-1 真实场景首用即崩——three r166 的 BatchedMesh.getColorAt 直接读
// _colorsTexture.image.data，而该纹理只在 setColorAt 时懒初始化（全 1 白色填充），
// 本仓 SceneBatcher 从不 setColorAt → 真实批次颜色纹理恒为 null，原色捕获第一个
// 命中的实例就抛 TypeError，traverse 中断、一个实例都点不亮，异常还被 App 的
// 「高亮失败不打断审批流」catch 静默吞掉。P1-1 未合批的单件点位静默漏高亮。
// P1-2 覆盖缺口（多实例/无匹配/脏 batchUserData/多包共用/混合选择）。
describe('HouseScene 点位级高亮覆盖（第三步）', () => {
  const makeScene = () => new HouseScene({ addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement);

  const emissiveMock = () => ({
    r: 0.1, g: 0.2, b: 0.3,
    set(r: number) { this.r = r; return this; },
    copy(c: { r: number; g: number; b: number }) { this.r = c.r; this.g = c.g; this.b = c.b; return this; },
    clone() { return { r: this.r, g: this.g, b: this.b, set() { return this; }, copy() { return this; } }; },
  });

  /** 造一个合批点位批次：entries = instanceId → objectId；precolored 预置原色（= 已 setColorAt 过）。 */
  const makeBatch = (
    entries: Array<[number, string]>,
    precolored: Array<[number, { r: number; g: number; b: number }]> = [],
  ): any => {
    const batch = new (THREE.BatchedMesh as any)();
    batch.userData.batchUserData = new Map<number, Record<string, unknown>>(
      entries.map(([instanceId, objectId]) => [instanceId, { objectId }]),
    );
    for (const [instanceId, color] of precolored) batch.setColorAt(instanceId, color);
    return batch;
  };

  /** 造一个「未合批、留在原位」的单件点位：unit 组带 objectId，零件 mesh 只有 part/materialRole。 */
  const makeUnbatchedPoint = (objectId: string): { group: any; part: any } => {
    const group = new THREE.Group() as any;
    group.userData = { objectId, type: objectId.slice(0, objectId.indexOf(':')) };
    // 真实 three 的 Group 没有 material（mock 的 Group 继承自 MockObject3D 才有）——
    // 显式置空以复现「只有零件 mesh 该被高亮」。
    group.material = undefined;
    const part = new THREE.Mesh() as any;
    part.userData = { part: 'drain', materialRole: 'fixture_body' };
    part.material = { emissive: emissiveMock() };
    group.add(part);
    return { group, part };
  };

  it('P0-1：从未着色的批次（颜色纹理未初始化）高亮不抛错，原色按白色兜底、恢复为白', () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const batch = makeBatch([[0, 'electrical:sock_kitchen_gas'], [1, 'electrical:sock_living_ac']]);
      scene.getScene().add(batch);
      // 真实批次从未 setColorAt → getColorAt 必抛 TypeError。两个命中实例都必须点亮
      // （旧实现在第一个实例就中断 traverse，一个都不亮）
      expect(() => scene.highlightPoints(['electrical:sock_kitchen_gas', 'electrical:sock_living_ac'])).not.toThrow();
      expect(batch.colorLog.get(0)).toEqual({ r: 1, g: 0xaa / 255, b: 0 }); // 0xffaa00
      expect(batch.colorLog.get(1)).toEqual({ r: 1, g: 0xaa / 255, b: 0 });
      vi.runAllTimers();
      // three 懒初始化纹理本身就是全 1 白色填充 → 白色就是真实默认原色（不是黑）
      expect(batch.colorLog.get(0)).toEqual({ r: 1, g: 1, b: 1 });
      expect(batch.colorLog.get(1)).toEqual({ r: 1, g: 1, b: 1 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('P0-1：getColorAt 返回 null（实例未激活/越界）时原色同样按白色兜底', () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const batch = makeBatch([[0, 'electrical:sock_kitchen_gas']]);
      // three 对未激活/越界实例返回 null 且不写 color
      batch.getColorAt = () => null;
      scene.getScene().add(batch);
      scene.highlightPoints(['electrical:sock_kitchen_gas']);
      expect(batch.colorLog.get(0)).toEqual({ r: 1, g: 0xaa / 255, b: 0 });
      vi.runAllTimers();
      expect(batch.colorLog.get(0)).toEqual({ r: 1, g: 1, b: 1 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('多实例同时命中全部着色；未命中的实例颜色不动', () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const batch = makeBatch(
        [[0, 'electrical:sock_kitchen_gas'], [1, 'electrical:sock_living_ac'], [2, 'electrical:sock_bedroom']],
        [[0, { r: 0.1, g: 0.2, b: 0.3 }], [1, { r: 0.4, g: 0.5, b: 0.6 }], [2, { r: 0.7, g: 0.8, b: 0.9 }]],
      );
      scene.getScene().add(batch);
      scene.highlightPoints(['electrical:sock_kitchen_gas', 'electrical:sock_bedroom']);
      expect(batch.colorLog.get(0)).toEqual({ r: 1, g: 0xaa / 255, b: 0 });
      expect(batch.colorLog.get(1)).toEqual({ r: 0.4, g: 0.5, b: 0.6 }); // 未命中不动
      expect(batch.colorLog.get(2)).toEqual({ r: 1, g: 0xaa / 255, b: 0 });
      vi.runAllTimers();
      expect(batch.colorLog.get(0)).toEqual({ r: 0.1, g: 0.2, b: 0.3 });
      expect(batch.colorLog.get(1)).toEqual({ r: 0.4, g: 0.5, b: 0.6 });
      expect(batch.colorLog.get(2)).toEqual({ r: 0.7, g: 0.8, b: 0.9 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('无匹配 id、batchUserData 缺失或不是 Map：不着色也不抛错', () => {
    const scene = makeScene();
    const batch = makeBatch([[0, 'electrical:sock_kitchen_gas']]);
    scene.getScene().add(batch);
    // 非空但命中为零
    expect(() => scene.highlightPoints(['electrical:sock_not_here'])).not.toThrow();
    expect(batch.colorLog.size).toBe(0);
    // batchUserData 整个缺失（真实场景：doors/hvac 等非点位批次的 BatchedMesh）
    const noMap = new (THREE.BatchedMesh as any)();
    scene.getScene().add(noMap);
    // batchUserData 存在但不是 Map（脏数据）
    const notMap = new (THREE.BatchedMesh as any)();
    notMap.userData.batchUserData = { 0: { objectId: 'electrical:sock_kitchen_gas' } };
    scene.getScene().add(notMap);
    // 用真实点位的 id 调用：只有带 Map 的真批次被着色，两个脏批次被守卫挡下
    expect(() => scene.highlightPoints(['electrical:sock_kitchen_gas'])).not.toThrow();
    expect(batch.colorLog.size).toBe(1);
    expect(noMap.colorLog.size).toBe(0);
    expect(notMap.colorLog.size).toBe(0);
  });

  it('多包共用同一实例：连点两个包（第二个含第一个的实例）仍恢复真实原色，不卡橙', () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const batch = makeBatch(
        [[0, 'electrical:sock_kitchen_gas'], [1, 'electrical:sock_living_ac']],
        [[0, { r: 0.1, g: 0.2, b: 0.3 }], [1, { r: 0.4, g: 0.5, b: 0.6 }]],
      );
      scene.getScene().add(batch);
      scene.highlightPoints(['electrical:sock_kitchen_gas']); // 包 A
      scene.highlightPoints(['electrical:sock_kitchen_gas', 'electrical:sock_living_ac']); // 包 B 与 A 共用实例 0
      vi.runAllTimers();
      expect(batch.colorLog.get(0)).toEqual({ r: 0.1, g: 0.2, b: 0.3 });
      expect(batch.colorLog.get(1)).toEqual({ r: 0.4, g: 0.5, b: 0.6 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('P1-1：未合批的单件点位（组内不足 2 件）按父链 objectId 走 emissive 兜底并恢复', () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const { group, part } = makeUnbatchedPoint('plumbing:drain_kitchen');
      scene.getScene().add(group);
      // 另一个不在本次选择里的单件点位：不能被顺手点亮
      const other = makeUnbatchedPoint('plumbing:drain_bath');
      scene.getScene().add(other.group);

      scene.highlightPoints(['plumbing:drain_kitchen']);
      expect(part.material.emissive.r).toBe(HL_ORANGE.r);
      expect(other.part.material.emissive.r).toBe(0.1); // 未命中不动
      vi.runAllTimers();
      expect(part.material.emissive.r).toBe(0.1); // 恢复真实原色
    } finally {
      vi.useRealTimers();
    }
  });

  it('P1-1：未合批单件点位在竞态窗口内连点两次，恢复后不卡橙', () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const { group, part } = makeUnbatchedPoint('plumbing:drain_kitchen');
      scene.getScene().add(group);
      scene.highlightPoints(['plumbing:drain_kitchen']);
      scene.highlightPoints(['plumbing:drain_kitchen']);
      vi.runAllTimers();
      expect(part.material.emissive.r).toBe(0.1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('混合选择：房间/墙（highlightObjects）与合批点位（highlightPoints）同一次点包各自高亮、各自恢复', () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const wall = new THREE.Mesh() as any;
      wall.userData = { objectId: 'wall_x', roomId: 'room_a' };
      wall.material = { emissive: emissiveMock() };
      scene.getScene().add(wall);
      const batch = makeBatch([[0, 'electrical:sock_kitchen_gas']], [[0, { r: 0.4, g: 0.5, b: 0.6 }]]);
      scene.getScene().add(batch);

      // App.highlightApprovalPackage 的聚合口径：房间/对象走 highlightObjects，点位走 highlightPoints
      scene.highlightObjects(['wall_x']);
      scene.highlightPoints(['electrical:sock_kitchen_gas']);
      expect(wall.material.emissive.r).toBe(HL_ORANGE.r);
      expect(batch.colorLog.get(0)).toEqual({ r: 1, g: 0xaa / 255, b: 0 });
      // 批次对象自身 userData 没有 objectId/roomId → highlightObjects 不会重复着色合批实例
      expect(batch.colorLog.size).toBe(1);
      vi.runAllTimers();
      expect(wall.material.emissive.r).toBe(0.1);
      expect(batch.colorLog.get(0)).toEqual({ r: 0.4, g: 0.5, b: 0.6 });
    } finally {
      vi.useRealTimers();
    }
  });
});

// issue #66（2026-11-04）：多个系统同窗口改 emissive / 合批实例色时不互相覆盖。
// 「去 3D 看这包」用 6000ms 高亮（App.viewPackageIn3d），窗口面比 1200ms 大得多。
// 窗口内另一系统再改同一个突变目标时，旧簿记（按材质/实例键的递增令牌，四条路径各一套、
// 与外来写入互不相识）两种死法：
//   ① 后到者把先到者留下的橙当原色捕获 → 到期写回橙 → 材质永久卡橙；且短窗口到期先把
//      材质恢复成原色 → 长窗口被掐断（本组第 1、2 条，旧实现下必红）；
//   ② 到期把捕获的原色写回 → 灯具（InteriorLightingSystem.applyAppearance）/ 家具碰撞
//      检查（AnalysisTools.checkFurnitureCollisions）刚改进 emissive 的值被静默吞掉
//      （第 3、4 条，旧实现下必红）。
// 现制：highlight-layers.ts 分层栈——捕获一次 / 叠加不覆盖 / 外来写入让笔。
describe('HouseScene 高亮分层叠加：6s 窗口内多系统 emissive 变更不互相覆盖（issue #66）', () => {
  const makeScene = () => new HouseScene({ addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement);

  const emissiveMock = () => ({
    r: 0.1, g: 0.2, b: 0.3,
    set(r: number) { this.r = r; return this; },
    copy(c: { r: number; g: number; b: number }) { this.r = c.r; this.g = c.g; this.b = c.b; return this; },
    clone() { return { r: this.r, g: this.g, b: this.b, set() { return this; }, copy() { return this; } }; },
  });

  const meshWithId = (objectId: string): any => {
    const mesh = new THREE.Mesh() as any;
    mesh.userData = { objectId, roomId: 'room_a' };
    mesh.material = { emissive: emissiveMock() };
    return mesh;
  };

  const makeBatch = (
    entries: Array<[number, string]>,
    precolored: Array<[number, { r: number; g: number; b: number }]> = [],
  ): any => {
    const batch = new (THREE.BatchedMesh as any)();
    batch.userData.batchUserData = new Map<number, Record<string, unknown>>(
      entries.map(([instanceId, objectId]) => [instanceId, { objectId }]),
    );
    for (const [instanceId, color] of precolored) batch.setColorAt(instanceId, color);
    return batch;
  };

  it('复现旧实现的永久卡橙：1.2s 单点高亮窗口内起 6s 包高亮——短层到期不熄、6s 到期恢复真实原色', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const mesh = meshWithId('wall_x');
      scene.getScene().add(mesh);
      // t=0：MEP 协调路线（StateSync highlight_object，1200ms）先亮，捕获真实原色 0.1/0.2/0.3
      scene.highlightObject('wall_x');
      vi.advanceTimersByTime(500);
      // t=500：「去 3D 看这包」的 6s 高亮落在同一材质上。旧实现在这里把**橙色**当原色捕获
      scene.highlightObjects(['wall_x'], 6000);
      vi.advanceTimersByTime(700); // t=1200：1.2s 层到期——必须回落到 6s 层（仍橙）；
      expect(mesh.material.emissive.r).toBe(HL_ORANGE.r); // 旧实现此刻恢复成原色，6s 高亮被掐断
      vi.advanceTimersByTime(5300); // t=6500：6s 层（t=500 起算）到期
      // 旧实现写回 t=500 捕获到的橙 → 永久卡橙（本断言钉住）
      expect(mesh.material.emissive.r).toBe(0.1);
      expect(mesh.material.emissive.g).toBe(0.2);
      expect(mesh.material.emissive.b).toBe(0.3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('6s 包高亮窗口内 1.2s 单点高亮到期：叠加回落到 6s 层，仍然亮着', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const mesh = meshWithId('wall_x');
      scene.getScene().add(mesh);
      scene.highlightObjects(['wall_x'], 6000); // t=0：6s 层
      vi.advanceTimersByTime(1000);
      scene.highlightObject('wall_x'); // t=1000：1.2s 层（StateSync/MEP 系统）
      vi.advanceTimersByTime(1200); // t=2200：1.2s 层到期
      expect(mesh.material.emissive.r).toBe(HL_ORANGE.r); // 6s 层仍在，不能熄
      vi.advanceTimersByTime(3800); // t=6000：6s 层到期
      expect(mesh.material.emissive.r).toBe(0.1);
      expect(mesh.material.emissive.g).toBe(0.2);
      expect(mesh.material.emissive.b).toBe(0.3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('6s 窗口内外来系统（灯具/碰撞检查）改 emissive：到期 leave-as-is，不写回捕获的原色', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const mesh = meshWithId('wall_x');
      scene.getScene().add(mesh);
      scene.highlightObjects(['wall_x'], 6000); // t=0：捕获原色 0.1/0.2/0.3，置橙
      vi.advanceTimersByTime(1000);
      // t=1000：不走高亮簿记的另一系统直接写 emissive——InteriorLightingSystem.applyAppearance
      // 的 material.emissive.copy(color) / AnalysisTools.checkFurnitureCollisions 的
      // setHex(0xff0000) 同款。HouseScene 拦不住这类写入，正确行为是不把它当自己的高亮态覆盖掉。
      mesh.material.emissive.set(0xff0000);
      vi.advanceTimersByTime(5000); // t=6000：6s 层到期
      // 旧实现把捕获的 0.1 写回，外来系统的红色被静默吞掉（本断言钉住）
      expect(mesh.material.emissive.r).toBe(0xff0000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('6s 窗口内外来系统改了又清成自己的值：笔已易手，到期不抢笔（dormant）', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const mesh = meshWithId('wall_x');
      scene.getScene().add(mesh);
      scene.highlightObjects(['wall_x'], 6000);
      vi.advanceTimersByTime(1000);
      mesh.material.emissive.set(0xff0000); // 外来系统持笔
      vi.advanceTimersByTime(1000);
      mesh.material.emissive.set(0x000000); // 外来系统清成它认定的原值
      vi.advanceTimersByTime(4000); // t=6000：6s 层到期
      // 留在笔的所有者（外来系统）最后写的值上，不是本方捕获的 0.1
      expect(mesh.material.emissive.r).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('合批点位：6s 与 1.2s 两层同实例叠加，短层到期不掐断长窗口', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const batch = makeBatch([[0, 'electrical:sock_kitchen_gas']], [[0, { r: 0.1, g: 0.2, b: 0.3 }]]);
      scene.getScene().add(batch);
      scene.highlightPoints(['electrical:sock_kitchen_gas'], 6000); // t=0：长层
      vi.advanceTimersByTime(1000);
      scene.highlightPoints(['electrical:sock_kitchen_gas'], 1200); // t=1000：短层（页内再点一个包）
      vi.advanceTimersByTime(1200); // t=2200：短层到期
      // 旧实现按「最新令牌」在此刻把实例直接恢复成原色，6s 高亮被掐断（本断言钉住）
      expect(batch.colorLog.get(0)).toEqual(HL_ORANGE);
      vi.advanceTimersByTime(3800); // t=6000：长层到期
      expect(batch.colorLog.get(0)).toEqual({ r: 0.1, g: 0.2, b: 0.3 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('highlightObject（MEP/StateSync 路径）遇数组材质墙不抛：逐元素高亮并恢复', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const mesh = meshWithId('wall_array') as any;
      // 旧实现 singular 路径对数组材质直接 mat.emissive.set → TypeError（App 的
      // onVisualCommand 没有 catch，会打断 StateSync 命令处理）；第二个元素缺 emissive 必须跳过
      mesh.material = [{ emissive: emissiveMock() }, { emissive: undefined }];
      scene.getScene().add(mesh);
      expect(() => scene.highlightObject('wall_array')).not.toThrow();
      expect(mesh.material[0].emissive.r).toBe(HL_ORANGE.r);
      vi.runAllTimers();
      expect(mesh.material[0].emissive.r).toBe(0.1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('合批点位：实例色经 Float32Array 往返（真 three r166 存储精度）后到期仍恢复真实原色', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const batch = makeBatch([[0, 'electrical:sock_kitchen_gas']]);
      // 真 three r166（app/node_modules/three/src/objects/BatchedMesh.js:759/786）：
      // setColorAt 把颜色 color.toArray 写进 _colorsTexture 的 Float32Array
      // （_initColorsTexture 以全 1 白色填充），getColorAt 再 color.fromArray 读回——
      // 双精度值经此往返有 ~1e-7 精度损失（0.4019777798321958 → 0.4019777774810791）。
      // 本文件 mock 的 colorLog 存普通对象（双精度原值），正好绕过这条真实路径；这里把
      // setColorAt 换成 Float32 往返复现它。旧实现 colorsEqual 严格 === → 没有任何外来
      // 写入时 holdsPen() 也返回 false → release 跳过恢复并清空原色 → 一次高亮到期后
      // 合批实例仍为橙色；再次高亮还会把残留橙色当原色捕获（越污染越错）。两条断言在
      // 严格比较下必红（codex 审查 blocking）。
      const toF32 = (c: number) => new Float32Array([c])[0];
      batch.setColorAt = (id: number, color: { r: number; g: number; b: number }) => {
        // 与原 mock 同样复现懒初始化（颜色纹理首写才建），只是写进去的值先过 Float32
        if (!batch.colorsTexture) batch.colorsTexture = { image: { data: new Float32Array(64).fill(1) } };
        batch.colorLog.set(id, { r: toF32(color.r), g: toF32(color.g), b: toF32(color.b) });
      };
      batch.setColorAt(0, { r: 0.1, g: 0.2, b: 0.3 }); // 预置原色（同样经 Float32）
      scene.getScene().add(batch);

      scene.highlightPoints(['electrical:sock_kitchen_gas'], 6000);
      // 读回的橙色 g 分量必须与双精度 0xaa/255 不同——证明确实走了 Float32 往返
      expect(batch.colorLog.get(0)?.g).not.toBe(0xaa / 255);
      expect(batch.colorLog.get(0)?.g).toBe(toF32(0xaa / 255));
      vi.runAllTimers();
      expect(batch.colorLog.get(0)).toEqual({ r: toF32(0.1), g: toF32(0.2), b: toF32(0.3) });
      // 二次高亮：第一次若残留橙色，旧实现把橙当原色捕获，恢复后仍卡橙
      scene.highlightPoints(['electrical:sock_kitchen_gas'], 6000);
      vi.runAllTimers();
      expect(batch.colorLog.get(0)).toEqual({ r: toF32(0.1), g: toF32(0.2), b: toF32(0.3) });
    } finally {
      vi.useRealTimers();
    }
  });

  it('同一目标二次高亮后立即 dispose：第二轮定时器必须被清掉（复用层栈时恢复 live 登记）', async () => {
    vi.useFakeTimers();
    try {
      const scene = makeScene();
      const renderSpy = vi.fn();
      scene.setOnRenderRequested(renderSpy);
      const mesh = meshWithId('wall_reuse');
      scene.getScene().add(mesh);
      scene.highlightObjects(['wall_reuse'], 6000);
      vi.runAllTimers(); // 第一轮到期：层栈空，onEmpty 把层栈移出 live（materialLayers 仍缓存它）
      scene.highlightObjects(['wall_reuse'], 6000); // 复用缓存层栈压第二轮（旧实现此处不加回 live）
      renderSpy.mockClear();
      scene.dispose();
      // dispose 必须清掉第二轮定时器：旧实现 live 只在创建时登记，复用时没加回 →
      // dispose 遍历不到 → 到期仍写材质并触发已销毁场景的 requestRender（codex 审查 minor）
      vi.runAllTimers();
      expect(mesh.material.emissive.r).toBe(HL_ORANGE.r); // 停在 dispose 时的值，没被恢复写回
      expect(renderSpy).not.toHaveBeenCalled(); // 已销毁场景不再被请求渲染
    } finally {
      vi.useRealTimers();
    }
  });
});

// ─── 诊断生命周期（PR #122 Codex blocking，审查提交 ad457b39）─────────────────
// 病根两半：① 首建构造 hvacSources 时没有外机来源 → confirmed 锚点 outdoor_a2 解不出；
// ② 诊断是单一数组，首建覆盖赋值、重建只 push → 成功重建后旧错误仍在，导出守卫据此
// 拒绝一份完好场景。这里两条都钉行为，不钉源码文本。
describe('HouseScene 诊断生命周期：diagnostics 只描述当前这次场景', () => {
  const canvas = () => ({ addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as HTMLCanvasElement;

  const electrical = [{ id: 'sock_living_ac', room: 'living', type: 'socket' as const, x: 9, z: 7, height: 0.3 }];
  const ceiling = [{ id: 'ac_living', room: 'living', type: 'ac_indoor' as const, x: 10, z: 7, height: 2.85 }];
  // 与 config/hvac.yaml 同形：锚点 id outdoor_a2 → ref outdoor id vrf_outdoor_a2（外机本体）。
  const outdoor = [{ id: 'vrf_outdoor_a2', platform: 'north_platform', x: 6.6, z: -0.75, direction: 'south' as const, width: 0.634, depth: 0.4, height: 0.404, bottom_y: 0.05, connection: { side: 'east' as const }, model: 'MJV-200W-E01-LHIV' }];
  const diagram = {
    anchors: [
      { id: 'outdoor_a2', status: 'confirmed' as const, system: 'refrigerant' as const, ref: { source: 'outdoor' as const, id: 'vrf_outdoor_a2' } },
      { id: 'indoor_living', status: 'confirmed' as const, system: 'refrigerant' as const, ref: { source: 'ceiling' as const, id: 'ac_living' } },
      { id: 'power_living', status: 'confirmed' as const, system: 'power' as const, ref: { source: 'electrical' as const, id: 'sock_living_ac' } },
    ],
    terminals: [],
    routes: [],
    reference_constraints: [],
  };
  /** implemented 投影（2026-11-10 起必带 hvac.outdoor：投影自洽性的最小形态）。 */
  const projection = (overrides: { outdoor?: unknown[] } = {}) => ({
    version: '2.0',
    lightingFixtures: [],
    plumbing: [],
    ceiling,
    hvac: {
      status: 'implemented',
      planId: 'A2',
      diagram,
      outdoor: overrides.outdoor ?? outdoor,
    },
    materials: { floor: { default: null, roomOverrides: {} } },
    presentation: { curtains: {} },
  }) as any;

  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

  it('首建不再产生 outdoor_a2 断引用诊断（外机随投影下发，outdoor 锚点照常落场景）', async () => {
    const errorSpy = quiet();
    try {
      const scene = new HouseScene(canvas());
      // 首建只拿 /api/project 的数据：投影 + house.electrical（没有 render-facts 的 hvac facts）。
      await scene.buildFromCatalog({ house: { rooms: [], electrical }, topics: [], renderFactsProjection: projection() });

      const diagnostics = scene.getPlacementDiagnostics();
      expect(diagnostics.filter((line) => line.includes('outdoor_a2'))).toEqual([]);
      // 外机确实在场景里：期望集（声明态）与落场景集一致，没有 missing。
      expect(scene.getHvacExportStatus()).toMatchObject({ required: true, ready: true, missing: [] });
      expect(scene.getHvacExportStatus().included).toContain('hvac:A2:anchor:outdoor_a2');
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('同一路径先产生诊断、再成功重建：重建后的 diagnostics 反映新场景，不残留旧错误', async () => {
    const { buildHvacBuilderSources } = await import('@shared/render/HvacBuilder');
    const errorSpy = quiet();
    try {
      const scene = new HouseScene(canvas());
      await scene.buildFromCatalog({ house: { rooms: [], electrical }, topics: [], renderFactsProjection: projection() });
      expect(scene.getPlacementDiagnostics()).toEqual([]);

      // ① 先走一次**缺外机来源**的 HVAC 构建（等价于历史首建路径）→ 诊断入列。
      scene.rebuildHvacProjection(projection(), { ceiling, electrical });
      const stale = scene.getPlacementDiagnostics().filter((line) => line.includes('outdoor_a2'));
      expect(stale).toHaveLength(1);
      expect(stale[0]).toContain('vrf_outdoor_a2');

      // ② 补齐来源后成功重建 → 本次场景没有这条错误了，它必须消失（原实现只 push，此处会残留）。
      scene.rebuildHvacProjection(projection(), buildHvacBuilderSources({ projection: projection(), electrical }));
      expect(scene.getPlacementDiagnostics().filter((line) => line.includes('outdoor_a2'))).toEqual([]);

      // ③ 反向对照：真实的解算失败仍然显形（不是「清空一次就永远为空」的假修复）。
      scene.rebuildHvacProjection(projection(), { electrical });
      expect(scene.getPlacementDiagnostics().filter((line) => line.includes('indoor_living')).length).toBeGreaterThan(0);
      expect(scene.getHvacExportStatus().missing).toContain('hvac:A2:anchor:indoor_living');
      // ④ 再次成功重建 → ③ 的诊断同样被替换掉。
      scene.rebuildHvacProjection(projection(), buildHvacBuilderSources({ projection: projection(), electrical }));
      expect(scene.getPlacementDiagnostics()).toEqual([]);
      expect(scene.getHvacExportStatus()).toMatchObject({ ready: true, missing: [] });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('#181 误拒的真实现场：外机已恢复显示、场景已完整，诊断不得继续挂着（导出守卫据此判失败）', async () => {
    // Codex ad457b39 描述的现场：首建缺外机来源 → 诊断入列；随后 refreshInfrastructure 用完整
    // 来源重建，外机回到场景（HVAC 期望集 ready=true），但旧实现在 diagnostics 里留着首建那条
    // 「outdoor_a2 断引用」→ 导出守卫先看 diagnostics，一份完好场景被拒。
    const { buildHvacBuilderSources } = await import('@shared/render/HvacBuilder');
    const errorSpy = quiet();
    try {
      const scene = new HouseScene(canvas());
      // 首建拿到的投影没有外机（历史 payload 形态）
      const projectionWithoutOutdoor = projection({ outdoor: [] });
      await scene.buildFromCatalog({ house: { rooms: [], electrical }, topics: [], renderFactsProjection: projectionWithoutOutdoor });
      expect(scene.getPlacementDiagnostics().filter((line) => line.includes('outdoor_a2'))).toHaveLength(1);

      // refreshInfrastructure：同一投影补齐外机来源后成功重建 → 外机回到场景
      scene.rebuildHvacProjection(projectionWithoutOutdoor, buildHvacBuilderSources({ projection: projectionWithoutOutdoor, electrical, outdoor }));
      expect(scene.getHvacExportStatus()).toMatchObject({ required: true, ready: true, missing: [] });
      expect(contentRoot(scene).children.some((child: any) => child.name === 'HVAC_CONFIRMED_ENTITIES')).toBe(true);
      // 场景已完整：诊断必须为空，导出守卫才不会被首建的旧结论误触发。
      expect(scene.getPlacementDiagnostics()).toEqual([]);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('containment: 重建只替换 HVAC 段，不清掉家具摆位/点位落位两段的结论', async () => {
    const errorSpy = quiet();
    try {
      const scene = new HouseScene(canvas());
      await scene.buildFromCatalog({ house: { rooms: [], electrical }, topics: [], renderFactsProjection: projection() });
      // 直接注入两段的既有结论（模拟本次建场已报告的问题）
      (scene as any).placementDiagnostics.scene = ['living:vanity: mount host "x" not found'];
      (scene as any).placementDiagnostics.points = ['point placement: sock_x along 越界'];
      scene.rebuildHvacProjection(projection(), { ceiling, electrical });
      const diagnostics = scene.getPlacementDiagnostics();
      expect(diagnostics).toContain('living:vanity: mount host "x" not found');
      expect(diagnostics).toContain('point placement: sock_x along 越界');
      // HVAC 段的结论是本次重建的，不是上一次的
      expect(diagnostics.filter((line) => line.includes('outdoor_a2'))).toHaveLength(1);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('拆改检视层只切自己的网格，并按快照精确恢复', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.builderViewRoot = new THREE.Group();
    scene.exportRoot = new THREE.Group();
    scene.demolitionRenovationActive = false;
    const renovation = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.34, depthTest: false, depthWrite: false }));
    renovation.userData = {
      inspectionLayer: 'demolition-renovation', inspectionVisibleOnly: true, inspectionOpacity: 0.34,
      renovationAction: 'demolish', sourceObjectId: 'w_part_a',
      inspectionInitial: { visible: false, opacity: 0.34, transparent: true, depthTest: false, depthWrite: false, renderOrder: 0 },
    };
    renovation.visible = false;
    const tile = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ opacity: 0.38 }));
    tile.userData = { inspectionLayer: 'wall-tile', inspectionInitial: { visible: false, opacity: 0.38, transparent: true, depthTest: true, depthWrite: false, renderOrder: 0 } };
    tile.visible = false;
    tile.renderOrder = 0;
    scene.builderViewRoot.add(renovation);
    scene.exportRoot.add(tile);

    scene.setDemolitionRenovationVisible(true);
    expect(renovation.visible).toBe(true);
    expect(renovation.renderOrder).toBe(110);
    expect((renovation.material as THREE.MeshBasicMaterial).depthTest).toBe(false);
    expect(tile.visible).toBe(false);
    expect(tile.renderOrder).toBe(0);

    scene.setDemolitionRenovationVisible(false);
    expect(renovation.visible).toBe(false);
    expect(renovation.renderOrder).toBe(0);
    expect((renovation.material as THREE.MeshBasicMaterial).opacity).toBe(0.34);
    expect((renovation.material as THREE.MeshBasicMaterial).depthTest).toBe(false);
    expect(tile.visible).toBe(false);
  });

  it('拆改状态按源对象去重计数', () => {
    const scene = Object.create(HouseScene.prototype) as any;
    scene.builderViewRoot = new THREE.Group();
    scene.demolitionRenovationActive = true;
    for (const [action, sourceObjectId] of [['demolish', 'w_part_a'], ['demolish', 'w_part_a'], ['modify', 'strip_putty_living_walls'], ['new', 'w_st_north']] as const) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
      mesh.userData = { inspectionLayer: 'demolition-renovation', renovationAction: action, sourceObjectId };
      scene.builderViewRoot.add(mesh);
    }
    expect(scene.getDemolitionRenovationStatus()).toEqual({ active: true, total: 3, demolish: 1, modify: 1, new: 1 });
  });

  it('拆改层在场景重建后保持开启并重放', async () => {
    const canvas = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
    const scene = new HouseScene(canvas);
    const projectData = {
      house: {
        rooms: [],
        sceneElements: [{ type: 'wall', id: 'w_new', x1: 0, z1: 0, x2: 1, z2: 0, thickness: 0.12, line_datum: 'centerline', structure: 'new_partition', structure_status: 'confirmed' }],
      },
      topics: [],
    };
    await scene.buildFromCatalog(projectData as any);
    scene.setDemolitionRenovationVisible(true);
    expect(scene.getDemolitionRenovationStatus().active).toBe(true);
    await scene.buildFromCatalog(projectData as any);
    expect(scene.getDemolitionRenovationStatus()).toMatchObject({ active: true, total: 1, new: 1 });
    const meshes: THREE.Mesh[] = [];
    (scene as any).builderViewRoot.traverse((object: any) => {
      if (object.userData?.inspectionLayer === 'demolition-renovation') meshes.push(object);
    });
    expect(meshes).toHaveLength(1);
    expect(meshes[0].visible).toBe(true);
  });
});
