/**
 * 契约测试：真实 `/api/project-snapshot` 响应 → 建场（issue #98 收尾，PR #122 §三.4）。
 *
 * 由来：`renderFactsProjection` 与 `furnishingsAll` 这两个字段在全部测试文件里**零命中**，
 * 16 轮审查每轮 CI 全绿却一次没抓到「响应层级漂移 / 宿主表被阶段过滤」——因为没有任何
 * 测试把服务端真正下发的响应交给建场代码。手捏响应正是绕过这个缺口的方式，所以本文件
 * **起一个真 server**（`server/index.ts`，真 config、真 ProjectCatalog、真投影），只把
 * 它 HTTP 返回的 JSON 喂给 `parseSceneInput → buildScene`（HouseScene.buildFromCatalog
 * 在 WebGL 之下的同一条链路）。
 *
 * 四条断言（与 PR #122 §三.4 逐条对应）：
 *   1. HVAC 装配源非空：投影 + electrical + 宿主索引能解出 `indoor_master` 锚点；
 *   2. 三件冷凝链遮蔽家具（condensate_pipe_ac_outlet / mb_vanity_pvc_wardrobe_entry /
 *      mb_vanity_pvc_service_chase）在建场结果里在场；
 *   3. 一期响应里 `night_corridor` 的标注坐标不是 (0,0)——它挂 `ld.wall_cabinet_tall`，
 *      一期视图排除该柜；若 `furnishingsAll` 被阶段过滤，宿主解不出，标注只能落到原点
 *      （fail-closed 之后是抛错，同样红）；
 *   4. 响应的字段与 app 侧消费的字段名逐一对应——用 TypeScript AST 扫
 *      `app/src/render/HouseScene.ts` / `app/src/App.ts` 里全部 `projectData?.x.y` 读取，
 *      逐条到真响应里取值；`renderFactsProjection` 若又漂回 `house` 内，这里当场红。
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { parseSceneInput, type SceneInput } from '../../shared/render/scene-input.js';
import { buildScene, type SceneBuildResult } from '../../shared/render/SceneBuilder.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { buildHvacBuilderSources, hvacAnchorPositions, type HvacBuilderSources } from '../../shared/render/HvacBuilder.js';
import { resolvePointPlacementInWalls, pointMountHostBounds } from '../../shared/point-placement.js';
import type { ProjectApiResponse, ProjectSnapshotResponse } from '../../shared/api-project.js';
import type { WallSegment } from '../../shared/types.js';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/** 三件冷凝链遮蔽家具（house.yaml 稳定 id）——2026-11-13 issue #116 已退役，本文件断言 2 钉其缺席。 */
const CONDENSATE_CHAIN_FURNITURE_IDS = [
  'mb.condensate_pipe',
  'mb.vanity_pvc_wardrobe_entry',
  'mb.vanity_pvc_service_chase',
] as const;

/** 一期按 ID 排除、但仍被 night_corridor 当作定位宿主的柜。 */
const PHASE_1_EXCLUDED_HOST_ID = 'ld.wall_cabinet_tall';

interface BuiltFromResponse {
  result: SceneBuildResult;
  sources?: HvacBuilderSources;
  anchors: Map<string, { x: number; z: number }>;
  /** parseSceneInput 的产物：建场实际消费的墙表（含回填后的 height），供墙顶标高断言。 */
  input: SceneInput;
}

/**
 * 把 `/api/project-snapshot` 响应按 HouseScene.buildFromCatalog（app/src/render/HouseScene.ts:728-779）
 * 的同一构造喂给建场链路：parseSceneInput → buildPlacementIndexes（墙几何 + 全量 furnishingsAll）
 * → buildHvacBuilderSources（投影 + electrical + 两份索引）→ buildScene。
 * 这里不手捏任何字段：输入就是 HTTP 响应本身。定位基准墙全量（#98 Tier 1）同样取自
 * 真 server 的 /api/project-snapshot（与 App 的 fetchProjectSnapshot 同源），经 parseSceneInput
 * 的 walls 入参传入——sceneElements 不含 suppressed 玻璃线，不传它则玻璃线旁的墙锚家具
 * 在建场结果里缺席。
 */
function buildFromApiResponse(body: ProjectApiResponse, anchorWalls?: WallSegment[]): BuiltFromResponse {
  const house = body.house;
  const input = parseSceneInput({
    rooms: house.rooms ?? [],
    platform: house.platform,
    elements: house.sceneElements,
    walls: anchorWalls,
    ceilingZones: house.ceilingZones,
    furnishings: house.furnishings,
    furnishingsAll: house.furnishingsAll,
    electrical: house.electrical,
    plumbing: house.plumbing,
  });
  const placementIndexes = buildPlacementIndexes({
    geometry: { walls: input.walls },
    furnishings: input.furnishingsAll ?? input.furnishings ?? {},
  });
  const projection = body.renderFactsProjection;
  const sources = projection
    ? buildHvacBuilderSources({
      projection,
      electrical: house.electrical ?? [],
      pointWalls: placementIndexes.pointWalls,
      mountHosts: placementIndexes.mountHosts,
    })
    : undefined;
  const result = buildScene({
    ...input,
    pointWalls: placementIndexes.pointWalls,
    options: {
      // 与 HouseScene.buildFromCatalog 同口径（2026-11-10 起）：buildScene 只拿 diagram
      // 派生冷凝链锚点，HVAC **实体**由页面在自己唯一的 HVAC 构建路径（rebuildHvacProjection）
      // 里建——诊断因此只有一个产地，成功重建能整体替换上一次的结论。
      ...(projection && sources
        ? { hvac: { diagram: projection.hvac.status === 'implemented' ? projection.hvac.diagram : undefined, sources } }
        : {}),
      // 主卫冷凝链穿墙锚点（与 HouseScene 同口径）。
      condensatePenetration: house.condensatePenetration,
    },
  });
  const anchors = projection && projection.hvac.status === 'implemented'
    ? hvacAnchorPositions(projection.hvac.diagram, sources)
    : new Map<string, { x: number; z: number }>();
  return { result, sources, anchors, input };
}

/** 取一个空闲端口：起真 server 时不与并行测试/本机服务抢固定端口。 */
async function reserveFreePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port > 0 ? resolve(port) : reject(new Error('未能分配到空闲端口'))));
    });
  });
}

/**
 * 用 TypeScript AST 收集 app 侧对快照响应（/api/project-snapshot，/api/project 的超集）的
 * **全部字段读取路径**。
 * 扫描 `projectData.house.rooms` / `this.projectData?.materialPreview?.atlases` 这类属性链，
 * 返回去掉根标识符后的路径（如 `house.rooms`）。注释与类型位置不会被计入，
 * 因此这里列出的就是「app 真正消费的字段名」。
 */
function collectConsumedProjectPaths(filePath: string): string[] {
  const source = ts.createSourceFile(
    filePath,
    readFileSync(filePath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const paths = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node)) {
      const segments: string[] = [];
      let current: ts.Expression = node;
      while (ts.isPropertyAccessExpression(current)) {
        segments.unshift(current.name.text);
        current = current.expression;
      }
      // 两种根形态：`projectData.house.x`（形参/局部量）与 `this.projectData?.house?.x`。
      let consumed: string | undefined;
      if (ts.isIdentifier(current) && current.text === 'projectData') consumed = segments.join('.');
      else if (current.kind === ts.SyntaxKind.ThisKeyword && segments[0] === 'projectData') consumed = segments.slice(1).join('.');
      if (consumed) paths.add(consumed);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...paths].sort();
}

/** 按 `a.b.c` 逐级查自有属性；返回 undefined 表示该路径在响应里不存在。 */
function lookupPath(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object' || !Object.prototype.hasOwnProperty.call(current, segment)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

describe('契约：真实 /api/project-snapshot 响应 → 建场', { timeout: 180_000 }, () => {
  let server: ChildProcess | undefined;
  let dataDir = '';
  let full: ProjectSnapshotResponse;
  let phase1: ProjectSnapshotResponse;
  let fullBuild: BuiltFromResponse;
  let phase1Build: BuiltFromResponse;

  const serverLogs: string[] = [];
  const serverExited = (): boolean => server !== undefined && (server.exitCode !== null || server.signalCode !== null);

  before(async () => {
    const port = await reserveFreePort();
    dataDir = mkdtempSync(join(tmpdir(), 'bontop-contract-scene-'));
    server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        DATA_DIR: dataDir,
        // 固定 token：避免测试在仓库根生成 .bontop-write-token（GET 不校验，仅防副作用）。
        BONTOP_WRITE_TOKEN: 'contract-test-token',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stdout?.on('data', (chunk) => serverLogs.push(String(chunk)));
    server.stderr?.on('data', (chunk) => serverLogs.push(String(chunk)));

    const base = `http://127.0.0.1:${port}/api/project-snapshot`;
    const deadline = Date.now() + 150_000;
    let lastError = '尚无响应';
    let fullBody: ProjectSnapshotResponse | undefined;
    while (Date.now() < deadline) {
      if (serverExited()) {
        throw new Error(`真实 server 提前退出（exitCode=${server.exitCode ?? server.signalCode}）：\n${serverLogs.join('')}`);
      }
      try {
        const response = await fetch(base);
        if (response.ok) {
          fullBody = (await response.json()) as ProjectSnapshotResponse;
          break;
        }
        lastError = `HTTP ${response.status}: ${(await response.text()).slice(0, 2000)}`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!fullBody) {
      throw new Error(`真实 server 未在超时内就绪（${lastError}）：\n${serverLogs.join('')}`);
    }
    full = fullBody;

    const phaseResponse = await fetch(`${base}?phase=phase_1_basic_occupancy`);
    assert.equal(phaseResponse.status, 200, 'GET /api/project-snapshot?phase=phase_1_basic_occupancy 必须 200');
    phase1 = (await phaseResponse.json()) as ProjectSnapshotResponse;

    // 定位基准墙全量（#98 Tier 1，快照重做）：full / phase1 各自消费本快照顶层的 walls，
    // 与 house.sceneElements / furnishings 同一次 catalog 载入——快照端点若漏发 walls，
    // 这里当场红（不再像旧口径那样从独立 /api/walls 端点另取，绕过快照边界）。
    assert.ok(Array.isArray(full.walls) && full.walls.length > 0, '全量快照响应缺非空顶层 walls：快照端点漏发墙表');
    assert.ok(Array.isArray(phase1.walls) && phase1.walls.length > 0, '一期快照响应缺非空顶层 walls：快照端点漏发墙表');

    fullBuild = buildFromApiResponse(full, full.walls);
    phase1Build = buildFromApiResponse(phase1, phase1.walls);
  });

  after(async () => {
    const child = server;
    if (child && !serverExited()) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 5_000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        child.kill('SIGTERM');
      });
    }
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it('断言 1：HVAC 装配源非空，三件冷凝链遮蔽家具能解出 indoor_master 锚点', () => {
    assert.ok(full.renderFactsProjection, '响应顶层缺 renderFactsProjection：HVAC 装配源为空，三件冷凝链家具会静默缺失');
    assert.equal(full.renderFactsProjection.hvac.status, 'implemented', 'renderFactsProjection.hvac 未就绪');
    assert.ok(fullBuild.sources, 'buildHvacBuilderSources 未产出装配源');
    assert.ok((fullBuild.sources.ceiling?.length ?? 0) > 0, 'HVAC 装配源 ceiling 为空');
    assert.ok((fullBuild.sources.electrical?.length ?? 0) > 0, 'HVAC 装配源 electrical 为空（power anchor 会静默丢掉）');
    // 外机（PR #122 Codex blocking，2026-11-10）：页面首建手上只有这份投影，没有 render-facts
    // 的 hvac facts；投影不带外机则 confirmed outdoor_a2 解不出，外机不画且导出被拒。
    assert.ok(full.renderFactsProjection.hvac.status === 'implemented');
    assert.ok((full.renderFactsProjection.hvac.outdoor?.length ?? 0) > 0,
      '响应里的 implemented 投影缺 hvac.outdoor：页面首建解不出 outdoor_a2（外机不画 + 诊断 + 导出被拒）');
    assert.ok((fullBuild.sources.outdoor?.length ?? 0) > 0, '首建装配源没有外机：buildHvacBuilderSources 未从投影取到 hvac.outdoor');
    assert.ok(fullBuild.anchors.has('outdoor_a2'), '首建源解不出 confirmed 外机锚点 outdoor_a2');

    const indoorMaster = fullBuild.anchors.get('indoor_master');
    assert.ok(indoorMaster, `indoor_master 锚点解不出（已解出：${[...fullBuild.anchors.keys()].join(', ')}）——三件冷凝链家具没有起点`);
    assert.ok(Number.isFinite(indoorMaster.x) && Number.isFinite(indoorMaster.z), 'indoor_master 锚点坐标非有限数');

    const chainDiagnostics = fullBuild.result.report.placementDiagnostics.filter((item) => item.startsWith('condensate chain:'));
    assert.deepEqual(chainDiagnostics, [], `冷凝链锚点解算失败：\n${chainDiagnostics.join('\n')}`);
  });

  it('断言 2：三件冷凝链遮蔽家具已退役、不再建场，主卧北墙两段衣柜在场', () => {
    // 2026-11-13 issue #116：冷凝链退役——三件链件（mb.condensate_pipe /
    // mb.vanity_pvc_wardrobe_entry / mb.vanity_pvc_service_chase）已从 house.yaml 删除，
    // 建场结果里不得再有它们。
    // 2026-12-02 设计变更：通顶柜 mb.full_height_cabinet 已删除，由主卧北墙两段
    // 950 衣柜（mb.wardrobe_north_west / mb.wardrobe_north_east，夹主卫门）取代，两段须在场。
    // 2026-12-02 晚：北墙两段按拆改拆除，衣柜改放主卫东墙西脸、单段 mb.wardrobe_mbath_east，
    // 该段须在场，两段不得再建场。
    const objectIds = fullBuild.result.index.furnitureMeshes.map((mesh) => String(mesh.userData.objectId));
    for (const id of CONDENSATE_CHAIN_FURNITURE_IDS) {
      assert.ok(!objectIds.includes(id), `退役链件 ${id} 不得再建场`);
    }
    assert.ok(objectIds.includes('mb.wardrobe_mbath_east'), '主卫东墙西脸单段衣柜 mb.wardrobe_mbath_east 必须在场');
    assert.ok(!objectIds.includes('mb.wardrobe_north_west'), '已拆改的北墙西段衣柜 mb.wardrobe_north_west 不得再建场');
    assert.ok(!objectIds.includes('mb.wardrobe_north_east'), '已拆改的北墙东段衣柜 mb.wardrobe_north_east 不得再建场');
    // #98 Tier 1：玻璃线旁的墙锚家具须在场——厨房北柜锚 w_kit_north（suppressed 玻璃线，
    // 只在快照顶层 walls 全量墙表里）；若建场链路没接 anchorWalls，这里当场红。
    assert.ok(objectIds.includes('kitchen.cabinet_run_north_east'), '厨房北柜 kitchen.cabinet_run_north_east 必须在场（墙锚 w_kit_north 玻璃线）');
    assert.ok(objectIds.includes('mb.dressing_table'), '梳妆台 mb.dressing_table 必须在场（墙锚 w_west_upper 玻璃线）');
  });

  it('断言 3：一期响应里挂在排除宿主上的点位标注坐标不是 (0,0)', () => {
    // 2026-12-09 业主裁定删 night_corridor（改带感应夜灯插座 sock_corridor_sensor_night），
    // 现无任何真实点位挂 ld.wall_cabinet_tall。本断言钉的是「宿主表被阶段过滤时，挂载点位
    // 的标注不能静默落原点」这一管线不变式——用一条合成的挂载点位注入响应夹具来复现该形态，
    // 不改任何配置（真实配置里已无此宿主挂载，属业主裁定，不在本测试伪造）。
    assert.equal(phase1.phase, 'phase_1_basic_occupancy');
    const phase1VisibleIds = Object.values(phase1.house.furnishings).flat().map((item) => item.id);
    assert.ok(
      !phase1VisibleIds.includes(PHASE_1_EXCLUDED_HOST_ID),
      `${PHASE_1_EXCLUDED_HOST_ID} 若不再被一期排除，本断言就测不到「宿主表被阶段过滤」这个失效形态`,
    );
    const phase1AllIds = Object.values(phase1.house.furnishingsAll).flat().map((item) => item.id);
    assert.ok(phase1AllIds.includes(PHASE_1_EXCLUDED_HOST_ID), 'house.furnishingsAll 缺一期排除的宿主柜：定位宿主表被阶段过滤');
    assert.ok(phase1Build.result.index.mountHosts.has(PHASE_1_EXCLUDED_HOST_ID), '建场 mountHosts 缺一期排除的宿主柜（furnishingsAll 未穿透到 SceneBuilder）');

    const nightCorridor = {
      id: 'fixture_mount_on_excluded_host',
      room: 'living_dining',
      type: 'socket',
      mount: { furniture_id: PHASE_1_EXCLUDED_HOST_ID, face: 'north', along: 0.30 },
      height: 1.30,
      count: 1,
    } as unknown as (typeof phase1.house.electrical)[number];
    assert.equal((nightCorridor as unknown as { x?: number }).x, undefined, '夹具点位仍带声明 x/z：本测试要验证的是关系派生，不是回落声明坐标');
    assert.equal((nightCorridor as unknown as { z?: number }).z, undefined, '夹具点位仍带声明 x/z：本测试要验证的是关系派生，不是回落声明坐标');

    // 与 AnnotationRenderer.planOf（app/src/render/annotations/AnnotationRenderer.ts:98）同一解算：
    // 索引取 buildScene 产物 index.pointWalls / index.mountHosts——正是 HouseScene 注入标注层的那两份。
    const { placement, diagnostic } = resolvePointPlacementInWalls(
      nightCorridor,
      phase1Build.result.index.pointWalls,
      phase1Build.result.index.mountHosts,
    );
    assert.ok(placement, `夹具点位标注坐标解不出（${diagnostic ?? '无诊断'}）——宿主表若被阶段过滤，标注只能落到原点`);
    assert.notDeepEqual([placement.x, placement.z], [0, 0], '夹具点位标注坐标落回原点：宿主表被阶段过滤');
    // 宿主脸派生（PR #253 round 3）：期望值在测试内从宿主包络与 mount 声明重算——
    // 北脸 z = 包络 minZ，x = 包络 minX + along；不抄录 (7.45, 5.55)。
    const mount = (nightCorridor as unknown as { mount?: { furniture_id: string; face: string; along: number } }).mount;
    assert.ok(mount, 'night_corridor must declare a mount');
    assert.equal(mount.face, 'north');
    const host = phase1Build.result.index.mountHosts.get(mount.furniture_id);
    assert.ok(host, `mount host ${mount.furniture_id} must be in the build index`);
    const hostBounds = pointMountHostBounds(host);
    assert.ok(hostBounds, `mount host ${mount.furniture_id} must have computable bounds`);
    const expectedX = hostBounds.minX + mount.along;
    const expectedZ = hostBounds.minZ;
    assert.ok(Math.abs(placement.x - expectedX) < 1e-6 && Math.abs(placement.z - expectedZ) < 1e-6,
      `night_corridor 标注坐标 (${placement.x}, ${placement.z}) 偏离宿主脸派生值 (${expectedX}, ${expectedZ})`);
  });

  it('断言 4：响应字段与 app 侧消费的字段名逐一对应（renderFactsProjection 层级漂移守护）', () => {
    const consumedPaths = [
      ...collectConsumedProjectPaths(join(ROOT, 'app/src/render/HouseScene.ts')),
      ...collectConsumedProjectPaths(join(ROOT, 'app/src/App.ts')),
    ];
    const uniquePaths = [...new Set(consumedPaths)].sort();
    // 扫描必须扫到这两个「零命中」过的字段，否则本断言自身失效。
    assert.ok(uniquePaths.includes('renderFactsProjection'), `app 侧字段扫描未发现 renderFactsProjection（扫到：${uniquePaths.join(', ')}）`);
    assert.ok(uniquePaths.includes('house.furnishingsAll'), `app 侧字段扫描未发现 house.furnishingsAll（扫到：${uniquePaths.join(', ')}）`);

    const missing = uniquePaths.filter((path) => lookupPath(full, path) === undefined);
    assert.deepEqual(missing, [], `app 消费但响应里不存在的字段路径：\n${missing.join('\n')}\n（renderFactsProjection 必须在响应顶层；house 内不再有副本）`);

    // 层级漂移的直接守卫：顶层有，house 内没有。
    assert.ok('renderFactsProjection' in full, 'renderFactsProjection 不在响应顶层');
    assert.ok(!('renderFactsProjection' in full.house), 'house 内出现了 renderFactsProjection 副本：层级重新漂移，消费方读顶层会拿到 undefined');
  });

  it('断言 5：快照建场后的墙顶标高与所属房间高一致（墙表无 height 时不得回落 3.0）', () => {
    // 2026-11-15 Codex 六审 blocking：快照墙表（catalog.getWalls() → WallSegment）本身无
    // height 字段；parseSceneInput 若不回填，SceneBuilder 按 wall.height ?? 3.0 回落，
    // 当前房间 2.8m 的墙会被无诊断地抬高 200mm。期望高一律取快照响应里房间自带的高，
    // 不写死 2.8——量房改层高时断言自动跟随。
    for (const [name, build, body] of [['全量', fullBuild, full], ['一期', phase1Build, phase1]] as const) {
      assert.ok(build.input.walls.length > 0, `${name} 建场墙表为空：断言自身失效`);
      const roomHeightById = new Map(body.house.rooms.map((room) => [room.id, room.height]));
      const fallbackHeight = body.house.rooms[0]?.height ?? 3;
      for (const wall of build.input.walls) {
        const expected = wall.rooms
          ?.map((id) => roomHeightById.get(id))
          .find((height) => height !== undefined) ?? fallbackHeight;
        assert.equal(
          wall.height,
          expected,
          `${name} 墙 ${wall.id ?? '(无 id)'} 顶标高 ${wall.height} ≠ 所属房间高 ${expected}（快照墙表缺 height 回填、SceneBuilder 回落 3.0）`,
        );
      }
    }
  });
});
