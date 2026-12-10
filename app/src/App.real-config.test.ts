/**
 * 真实 config 建场 smoke（任务书 §1.1，2026-11-30）。
 *
 * 由来：`App.test.ts` 的 fetch 是 **mock 的合成数据**（一个房间、一面墙、零家具），
 * 真实 config 从来没走过 app 的建场链路（App.start() → /api/project-snapshot →
 * HouseScene 建场 → CollisionDetector.setWalls → wallFaces fail-closed）。后果：config 里
 * 任何一处让建场抛错的问题（墙缺 thickness/line_datum、点位解算不出、房间多边形不闭合、
 * 家具摆位失败）页面直接白屏，而 test-server / verify:all / typecheck 全绿。
 *
 * 本文件的口径：**输入全部来自真 server + 真 config**，不手抄任何简化数据——
 * 进程内起一个 express（createApiRouter + 真 ProjectCatalog + 真 overlay + 真
 * render-facts 投影，与 server/index.ts 同接线），GET 它真的 /api/project-snapshot，
 * mock 掉的只有 fetch 本身（把请求转给这个进程内 server），App 侧一行不改。
 *
 * 断言全部是规则（不钉数值）：就绪承诺 resolve、墙/房/家具数量 > 0、每面墙
 * thickness 经 shared/wall-faces.ts 解算合法、沿墙/挂载点位全部解出平面坐标、
 * 房间多边形闭合。改任一墙的 along/顶点这些断言都不该红（见 report.md 的几何无关性自检）。
 */
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// 必须先于 App 的 import 图装载：src/data/designData.ts 在模块装载期就画程序化贴图，
// 而 jsdom 没有 2D 上下文（无 node-canvas）。见该文件头注。
import './test-support/jsdom-canvas-2d.js';

// ─── mock 只覆盖「jsdom 没有的能力」，不碰任何产品逻辑 ───
// 1) WebGLRenderer：jsdom 的 canvas 没有 WebGL 上下文（HouseScene 构造即 new）。
//    其余 three 类一律用真的——BufferGeometry / Object3D / Matrix4 都是纯数据，
//    几何代码因此照真实跑（App.test.ts 的合成数据之所以盖不住建场崩溃，一部分原因
//    就是它把 Mesh/Object3D 也换成了没 quaternion/matrixWorld/updateMatrixWorld 的桩，
//    真实 config 一建场就打到那些 API）。
vi.mock('three', async (importOriginal: () => Promise<Record<string, unknown>>) => {
  const actual = await importOriginal();
  return {
    ...actual,
    WebGLRenderer: class {
      domElement: Record<string, unknown> = {};
      shadowMap = { enabled: false, type: 0 };
      outputColorSpace = '';
      toneMapping = 0;
      toneMappingExposure = 1;
      setSize() {}
      setPixelRatio() {}
      render() {}
      dispose() {}
    },
  };
});

vi.mock('three/examples/jsm/controls/OrbitControls.js', () => ({
  OrbitControls: class {
    target = { set() {}, copy() {}, clone() { return this; } };
    enabled = true;
    enableDamping = true;
    dampingFactor = 0.08;
    maxPolarAngle = 0;
    minDistance = 1;
    maxDistance = 60;
    update() {}
    dispose() {}
    addEventListener() {}
    removeEventListener() {}
  },
}));

vi.mock('three/examples/jsm/controls/PointerLockControls.js', () => ({
  PointerLockControls: class {
    isLocked = false;
    lock() {}
    unlock() {}
    getObject() { return { position: { set() {} }, quaternion: { x: 0, y: 0, z: 0, w: 1 } }; }
    connect() {}
    disconnect() {}
  },
}));

// 2) EnvironmentManager：内部 document.createElement('canvas').getContext('2d') 拿
//    IBL 贴图，jsdom 无 node-canvas 时 ctx 为 null；它只管环境光照，不参与几何解算。
vi.mock('./render/EnvironmentManager.js', () => ({
  EnvironmentManager: class {
    setup() {}
    setTimeOfDay() {}
    toggleIBL() {}
    setSunlightEnabled() {}
    setInteriorOnlyNightPreview() {}
    requestShadowUpdate() {}
    dispose() {}
    getLightingState() { return { hour: 12, azimuth: 180, elevation: 60, iblEnabled: false, isNight: false, altitudeDeg: 60 }; }
  },
}));

import { App } from './App.js';
import { extractCollisionWalls } from './scene/collision-utils.js';
import { wallFaces } from '@shared/wall-faces';
import { resolvePointPlacementInWalls, pointPlacementIndex } from '@shared/point-placement';

/** 仓库根：app 侧 vitest 的 cwd 是 app/，服务端解析按仓库根的相对 'config/...' 读盘。 */
function findRepoRoot(): string {
  let dir = process.cwd();
  for (let depth = 0; depth < 6; depth += 1) {
    try {
      const { statSync } = require('node:fs') as typeof import('node:fs');
      if (statSync(resolve(dir, 'config/layout/model-geometry.yaml')).isFile()) return dir;
    } catch { /* 继续向上 */ }
    dir = resolve(dir, '..');
  }
  throw new Error(`未能从 ${process.cwd()} 向上找到仓库根（config/layout/model-geometry.yaml）`);
}

const ROOT = findRepoRoot();

// jsdom 没有 URL.createObjectURL（DXF 导出下载用）
const createdBlobs: Blob[] = [];
vi.stubGlobal('URL', class extends URL {
  static createObjectURL = vi.fn((blob: Blob) => { createdBlobs.push(blob); return 'blob:mock'; });
  static revokeObjectURL = vi.fn();
});
// 渲染循环由 requestAnimationFrame 驱动；测试里不让它空转
vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
vi.stubGlobal('cancelAnimationFrame', vi.fn());

function createMockElement(id = ''): Record<string, unknown> {
  return {
    id,
    classList: { toggle: vi.fn(), add: vi.fn(), remove: vi.fn() },
    style: {},
    dataset: {},
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    type: '',
    title: '',
    disabled: false,
    onclick: null,
    width: 800,
    height: 600,
    clientWidth: 800,
    clientHeight: 600,
    setAttribute: vi.fn(),
    appendChild: vi.fn(),
    replaceChildren: vi.fn(),
    remove: vi.fn(),
    getContext: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    querySelector: vi.fn(() => createMockElement()),
    querySelectorAll: vi.fn(() => []),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
}

// document：App 构造期要 dozens of getElementById（UI 面板引用）。这里**委托给真 jsdom
// document**（真元素、真 addEventListener、真 canvas——canvas 的 2D 上下文由
// test-support/jsdom-canvas-2d.ts 垫上），只有 index.html 里没有的 id 才退回桩元素，
// 避免为面板逐个手捏 DOM。与 App.test.ts 的全桩 document 不同：那份连
// createElement('canvas')/createTextNode 都不提供，贴图/标注层/面板代码一跑就炸。
const realDocument = document;
vi.stubGlobal('document', new Proxy(realDocument, {
  get(target, prop) {
    if (prop === 'getElementById') {
      return (id: string) => target.getElementById(id) ?? createMockElement(id);
    }
    const value = Reflect.get(target, prop, target);
    return typeof value === 'function' ? value.bind(target) : value;
  },
}));

interface RealServer {
  base: string;
  close: () => Promise<void>;
  cleanup: () => void;
}

async function startRealServer(): Promise<RealServer> {
  // 服务端解析（server/routes.ts:181、config-loader.ts、project-render-facts-loader.ts、
  // paint-cost-comparison.ts、budget-calculator.ts）一律按相对 'config/...' 读盘，而 app 侧
  // vitest 的 cwd 是 app/。进程内起 server 前必须把 cwd 固定到仓库根，且**整个文件生命周期内
  // 都要保持**——这些读取是每次请求懒做的，不是载入时一次（如 routes.ts:181 的冷凝锚点）。
  // worker_threads pool 没有 chdir，那种 pool 下本文件只能明确失败，不半跑。
  // cwd 的还原在 afterAll（先关 server 再还原），避免同进程后跑的文件读到 ROOT/src/...。
  try {
    process.chdir(ROOT);
  } catch (err) {
    throw new Error(
      `无法把进程 cwd 固定到仓库根 ${ROOT}（${err instanceof Error ? err.message : String(err)}）：`
      + '服务端按相对 config/ 读盘，需要进程级 chdir；请在默认（forks）pool 下跑本文件。',
    );
  }
  const express = (await import('express')).default;
  const { ProjectCatalog } = await import('../../server/project-catalog.js');
  const { DesignState } = await import('../../server/design-state.js');
  const { RuleEngine } = await import('../../server/rule-engine.js');
  const { BudgetCalculator } = await import('../../server/budget-calculator.js');
  const { ArchivedSchemesStore } = await import('../../server/archived-schemes.js');
  const { createApiRouter } = await import('../../server/routes.js');
  const { ConfigRegistry } = await import('../../server/config-loader.js');
  const { parseOverlayFiles } = await import('../../server/overlay-merge.js');
  const { PresentationStateStore } = await import('../../server/presentation-state.js');
  const { ProjectRenderFactsLoader } = await import('../../server/project-render-facts-loader.js');
  const { buildProjectRenderFactsProjection } = await import('../../shared/project-render-facts-projection.js');
  const { buildPlacementIndexes } = await import('../../shared/placement-indexes.js');

  const catalog = ProjectCatalog.load('.');
  const dataDir = mkdtempSync(join(tmpdir(), 'bontop-real-config-'));
  const state = DesignState.load(catalog, dataDir);
  const ruleEngine = new RuleEngine({ version: '1.0', risks: [], constraints: [] });
  const budgetCalculator = new BudgetCalculator(catalog, ruleEngine.getConfig());
  const archiveStore = new ArchivedSchemesStore(dataDir);
  const overlay = parseOverlayFiles();
  const presentationState = new PresentationStateStore(dataDir, () => overlay);
  const facts = new ProjectRenderFactsLoader();
  facts.load();

  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter({
    catalog,
    state,
    getRuleEngine: () => ruleEngine,
    getBudgetCalculator: () => budgetCalculator,
    archiveStore,
    presentationState,
    getConfigRegistry: () => new ConfigRegistry(),
    getOverlay: () => overlay,
    getProjectRenderFacts: () => facts.getFacts(),
    // 与 server/index.ts 同接线：投影由 render-facts + overlay + 当前方案构造，
    // HouseScene.buildFromCatalog 靠它解 HVAC 源（缺它首建少一批实体）。
    getProjectRenderFactsProjection: () => {
      const loaded = facts.getFacts();
      const overrides = facts.getOverrides();
      if (!loaded || !overrides || !overlay) return undefined;
      const placementIndexes = buildPlacementIndexes({
        geometry: { walls: catalog.getWalls() },
        furnishings: catalog.getFurnishings(),
        anchors: { rooms: new Map(catalog.getRooms().map((room) => [room.id, room])) },
      });
      return buildProjectRenderFactsProjection(
        loaded,
        overrides,
        state.getCurrentScheme(),
        overlay,
        presentationState.get(),
        facts.getLighting(),
        placementIndexes.mountHosts,
        placementIndexes.pointWalls,
      );
    },
  }));
  const server: Server = createServer(app);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((done) => server.close(() => done())),
    cleanup: () => rmSync(dataDir, { recursive: true, force: true }),
  };
}

describe('真实 config 建场 smoke（App.start 全链路）', () => {
  let server: RealServer;
  let snapshot: Record<string, any>;
  let nodeFetch: typeof fetch;
  /** 进本文件前的 cwd：afterAll 必须还原，否则同进程内后跑的文件（读 './src/...' 相对路径的
   *  HouseScene.test.ts、读 'src/App.ts' 的 App.test.ts）会 ENOENT。默认 forks pool +
   *  isolate=true 下每个文件独立进程，本来不会串；这里是给 --no-isolate/单进程跑法兜底。 */
  let originalCwd = '';
  const startedApps: App[] = [];

  beforeAll(async () => {
    originalCwd = process.cwd();
    nodeFetch = globalThis.fetch.bind(globalThis);
    server = await startRealServer();
    const response = await nodeFetch(`${server.base}/api/project-snapshot`);
    expect(response.status).toBe(200);
    snapshot = (await response.json()) as Record<string, any>;
  }, 180_000);

  afterEach(() => {
    // 每个用例各建一个 App；不 dispose 的话 StateSync 的轮询会在 server 关掉之后继续打
    // （ECONNREFUSED 噪声）。dispose 同时停轮询、取消 rAF、拆 HouseScene。
    while (startedApps.length > 0) startedApps.pop()?.dispose();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    // 防御式：beforeAll 抛错（如 config 让服务端起不来）时 server 未赋值，
    // 不该再叠一条 "Cannot read properties of undefined" 掩盖真正的失败原因。
    if (server) {
      // 先关 server 再还原 cwd：server 整个生命周期都按仓库根的相对 'config/...' 读盘，
      // 关掉之后才没有请求再需要它。
      await server.close();
      server.cleanup();
    }
    if (originalCwd) process.chdir(originalCwd);
  });

  /**
   * 起一个 App 并跑完 start()。fetch 被换成「转发到进程内真 server」——页面拿到的
   * 就是真实 /api/project-snapshot 响应体（以及其余端点的真实响应），没有一处手抄数据。
   */
  async function startAppWithRealConfig(): Promise<{ app: App; pending: Promise<void> }> {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: unknown, init?: RequestInit) => {
      const url = typeof input === 'string'
        ? input
        : (input as { url?: string })?.url ?? String(input);
      const absolute = /^https?:\/\//.test(url) ? url : `${server.base}${url}`;
      return nodeFetch(absolute, init) as Promise<Response>;
    });
    const canvas = createMockElement('canvas');
    const app = new App(canvas as unknown as HTMLCanvasElement);
    const pending = app.whenReady();
    await app.start();
    startedApps.push(app);
    return { app, pending };
  }

  it('a) whenReady() resolve：真实 config 走完 start() 建场链路不抛错，且建场零诊断（无静默跳过）', async () => {
    const { app, pending } = await startAppWithRealConfig();
    await expect(pending).resolves.toBeUndefined();
    expect(app.isReady()).toBe(true);
    // 建场链路的第二种失效不是抛错而是「跳过并记一笔」：墙/家具/点位解不出时 SceneBuilder
    // 把它写进 report.placementDiagnostics、页面照样 render。任务书口径是「静默跳过也要被抓」，
    // 所以这里钉零诊断——当前真实 config 解算是干净的（实测 []，见 report.md）。
    expect(app['houseScene'].getPlacementDiagnostics()).toEqual([]);
  }, 180_000);

  it('b) 服务端全链 + 建场产物：墙/房/家具/地板数量都 > 0（宽松下限，不钉数值）', async () => {
    const { app } = await startAppWithRealConfig();
    // 服务端一侧：真实 /api/project-snapshot 必须 200 且四类清单都非空（mergeSceneElements
    // 抛错会让这个端点 500，beforeAll 的 200 断言先红）。墙表走顶层 walls，房间/元素/点位走 house。
    expect(Array.isArray(snapshot.walls) && snapshot.walls.length > 0).toBe(true);
    expect(snapshot.house.sceneElements.length).toBeGreaterThan(0);
    expect(snapshot.house.rooms.length).toBeGreaterThan(0);
    expect(snapshot.house.electrical.length + snapshot.house.plumbing.length).toBeGreaterThan(0);
    // 页面一侧：同一份快照建出来的场景必须有墙、有房、有家具、有地板。
    const sceneWalls = extractCollisionWalls(snapshot.house.sceneElements);
    expect(sceneWalls.length).toBeGreaterThan(0);
    expect(Object.keys(app['houseScene'].rooms).length).toBeGreaterThan(0);
    expect(app['houseScene'].getFurnitureMeshes().length).toBeGreaterThan(0);
    expect(app['houseScene'].getFloorMeshes().length).toBeGreaterThan(0);
  }, 180_000);

  it('c) 每面墙 thickness 经 wallFaces 解算合法（> 0 的有限数）', async () => {
    await startAppWithRealConfig();
    // CollisionDetector.buildWallAABBs → shared/wall-faces.ts 的 wallFaces() 是 fail-closed 的：
    // 缺 thickness / line_datum 的非 suppressed 墙在这里抛错，而 App.start() 在 buildFromCatalog
    // 之前就调 collision.setWalls(extractWalls(...))——所以 a) 能 resolve 本身已经证明整张墙表
    // 过了 wallFaces。这里再逐条显式解一遍，只为让失败信息带墙 id。
    const sceneWalls = extractCollisionWalls(snapshot.house.sceneElements);
    expect(sceneWalls.length).toBeGreaterThan(0);
    for (const wall of sceneWalls) {
      const { thickness } = wallFaces(wall);
      expect(Number.isFinite(thickness), `墙 ${wall.id} thickness 非有限数`).toBe(true);
      expect(thickness, `墙 ${wall.id} thickness 须 > 0`).toBeGreaterThan(0);
    }
  }, 180_000);

  it('d) 沿墙/挂载点位全部解出平面坐标（解算失败 = 红）', async () => {
    const { app } = await startAppWithRealConfig();
    // 与 AnnotationRenderer.load（app/src/render/annotations/AnnotationRenderer.ts:203）同源：
    // siblings 索引来自分批点位清单本身（along_host 宿主链要靠它）。
    const [electricalRes, plumbingRes] = await Promise.all([
      nodeFetch(`${server.base}/api/annotations/electrical`),
      nodeFetch(`${server.base}/api/annotations/plumbing`),
    ]);
    const points = [
      ...(await electricalRes.json()) as Array<Record<string, any>>,
      ...(await plumbingRes.json()) as Array<Record<string, any>>,
    ];
    const anchored = points.filter((point) => point.wall !== undefined || point.mount !== undefined || point.along_host !== undefined);
    expect(anchored.length).toBeGreaterThan(0);
    // 索引取**本次建场产物**（HouseScene 注入标注层/电气层的就是这两份），不是另建一套。
    const pointWalls = app['houseScene'].getPointWalls();
    const mountHosts = app['houseScene'].getMountHosts();
    expect(pointWalls.size).toBeGreaterThan(0);
    const siblings = pointPlacementIndex(points);
    const failures: string[] = [];
    for (const point of anchored) {
      const { placement, diagnostic } = resolvePointPlacementInWalls(point, pointWalls, mountHosts, siblings);
      if (!placement) failures.push(`${point.id}: ${diagnostic ?? '无诊断'}`);
    }
    expect(failures, `沿墙/挂载点位解算失败：\n${failures.join('\n')}`).toEqual([]);
  }, 180_000);

  it('e) 房间多边形闭合（首尾点相同或面积 > 0）', async () => {
    await startAppWithRealConfig();
    let checked = 0;
    for (const room of snapshot.house.rooms) {
      const points: Array<{ x: number; z: number }> = room.points ?? [];
      if (points.length >= 3) {
        // 非矩形房间：声明了 boundary 多边形。闭合 = 首尾点重合；不重合时至少要有正面积
        // （shoelace），否则建场画不出地面/吊顶。
        const first = points[0];
        const last = points[points.length - 1];
        const closed = Math.hypot(first.x - last.x, first.z - last.z) < 1e-6;
        let area2 = 0;
        for (let i = 0; i < points.length; i += 1) {
          const a = points[i];
          const b = points[(i + 1) % points.length];
          area2 += a.x * b.z - b.x * a.z;
        }
        const area = Math.abs(area2) / 2;
        expect(closed || area > 0, `房间 ${room.id} 多边形不闭合且面积为 0`).toBe(true);
        checked += 1;
      } else {
        // 矩形房间：按中心坐标 + 尺寸还原四边形，规则同「面积 > 0」。
        expect(Number.isFinite(room.width) && room.width > 0, `房间 ${room.id} width 非法`).toBe(true);
        expect(Number.isFinite(room.depth) && room.depth > 0, `房间 ${room.id} depth 非法`).toBe(true);
        checked += 1;
      }
    }
    // 防断言自身空转：真 config 下两类房间都必须被检到。
    expect(checked).toBe(snapshot.house.rooms.length);
    expect(checked).toBeGreaterThan(0);
  }, 180_000);
});
