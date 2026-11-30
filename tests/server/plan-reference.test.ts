import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import { roomClearPolygon, type ClearEdgeInput, type ClearSegmentInput, type ClearHost, type PlanPoint } from '../../shared/plan-reference/room-clear.js';
import { runPlanReference, APPROXIMATE_ROOMS, classifyEdges, toEdgeInputs, referenceHosts, parsePlanReference, parseEnvelopeOpenings, clearBySlices, ENVELOPE_OPEN_TYPES } from '../../shared/plan-reference/plan-check.js';
import type { VertexLayoutYaml } from '../../shared/types.js';

// ── roomClearPolygon ────────────────────────────────────────────────────────
// 顶点顺序约定（shared/plan-reference/room-clear.ts 头注）：有向面积 > 0，内部在有向边左侧。
// 以下夹具全部按此顺序给；单位 = 米（与 thickness 同单位）。

function host(id: string, axis: 'ns' | 'ew', thickness: number, extra: Partial<ClearHost> = {}): ClearHost {
  return { id, axis, thickness, line_datum: 'centerline', ...extra };
}

/** 整条边一个 hosted 段（覆盖整条边）的 edges 声明；hostIds 与 polygon 同长同下标。 */
function edgesOf(polygon: PlanPoint[], hostIds: string[]): ClearEdgeInput[] {
  return hostIds.map((id, i) => {
    const from = polygon[i];
    const to = polygon[(i + 1) % polygon.length];
    const along = Math.abs(to.x - from.x) < 1e-9 ? 'z' : 'x';
    return [{ kind: 'hosted', from: Math.min(from[along], to[along]), to: Math.max(from[along], to[along]), hostId: id } as ClearSegmentInput];
  });
}

describe('roomClearPolygon', () => {
  it('矩形房间：净尺寸 = 中线尺寸 − 两侧半厚之和', () => {
    // 中线矩形 4.0 × 3.0；四边宿主都是 0.12 厚 → 每侧内收 0.06。
    const polygon: PlanPoint[] = [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }];
    const edgeHosts = ['w_north', 'w_east', 'w_south', 'w_west'];
    const hosts = new Map<string, ClearHost>([
      ['w_north', host('w_north', 'ew', 0.12)],
      ['w_east', host('w_east', 'ns', 0.12)],
      ['w_south', host('w_south', 'ew', 0.12)],
      ['w_west', host('w_west', 'ns', 0.12)],
    ]);
    const r = roomClearPolygon({ roomId: 'rect', polygon, edges: edgesOf(polygon, edgeHosts), hosts });
    assert.ok(Math.abs(r.clearWidth - (4 - 0.06 - 0.06)) < 1e-9, `clearWidth ${r.clearWidth}`);
    assert.ok(Math.abs(r.clearDepth - (3 - 0.06 - 0.06)) < 1e-9, `clearDepth ${r.clearDepth}`);
    assert.equal(r.polygon.length, 4);
    // 顶点是内收边线的交点，不是按比例缩放：每个顶点 = 原顶点向内各挪半厚。
    assert.deepEqual(r.polygon.map((p) => [p.x, p.z]).map(([x, z]) => [Number(x.toFixed(9)), Number(z.toFixed(9))]), [
      [0.06, 0.06], [3.94, 0.06], [3.94, 2.94], [0.06, 2.94],
    ]);
  });

  it('矩形房间：两侧宿主厚度不同，各边按自己的宿主内收', () => {
    const polygon: PlanPoint[] = [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }];
    const hosts = new Map<string, ClearHost>([
      ['w_north', host('w_north', 'ew', 0.12)],
      ['w_east', host('w_east', 'ns', 0.2)],
      ['w_south', host('w_south', 'ew', 0.12)],
      ['w_west', host('w_west', 'ns', 0.36)],
    ]);
    const r = roomClearPolygon({ roomId: 'rect2', polygon, edges: edgesOf(polygon, ['w_north', 'w_east', 'w_south', 'w_west']), hosts });
    assert.ok(Math.abs(r.clearWidth - (4 - 0.1 - 0.18)) < 1e-9);
    assert.ok(Math.abs(r.clearDepth - (3 - 0.06 - 0.06)) < 1e-9);
  });

  it('L 形房间：相邻内收边线求交点，不是按顶点缩放；净宽/净深 = 外接最大值', () => {
    // 中线 L 形：外接 6×4，右上角缺 2×2（面积 > 0 的顺序，内部在左侧）。
    //      z
    //      ^   (0,4)──(4,4)
    //      |           │
    //  (0,0)──(6,0)────┘(4,2)   ← 缺口在右下
    //  这里做成右上角缺口：顶点 (0,0) (6,0) (6,2) (4,2) (4,4) (0,4)
    const polygon: PlanPoint[] = [{ x: 0, z: 0 }, { x: 6, z: 0 }, { x: 6, z: 2 }, { x: 4, z: 2 }, { x: 4, z: 4 }, { x: 0, z: 4 }];
    const edgeHosts = ['s_bottom', 's_right', 's_step', 's_inner_v', 's_top', 's_left'];
    const hosts = new Map<string, ClearHost>(edgeHosts.map((id, i) => [id, host(id, i % 2 === 0 ? 'ew' : 'ns', 0.2)]));
    const r = roomClearPolygon({ roomId: 'L', polygon, edges: edgesOf(polygon, edgeHosts), hosts });
    // 外接净宽 = 6 − 0.1 − 0.1；外接净深 = 4 − 0.1 − 0.1。
    assert.ok(Math.abs(r.clearWidth - 5.8) < 1e-9, `clearWidth ${r.clearWidth}`);
    assert.ok(Math.abs(r.clearDepth - 3.8) < 1e-9, `clearDepth ${r.clearDepth}`);
    assert.equal(r.polygon.length, 6);
    // 缺口在右上角（x 4..6, z 2..4）。凹角 (4,2) 处：台阶边（z=2，房间在北侧）内收到 z=1.9，
    // 竖边（x=4，房间在西侧）内收到 x=3.9，两线交点 = (3.9, 1.9)——凹角处两边内收都朝同一侧，
    // 顶点反而向外挪。按顶点缩放做不到：缩放会把 (4,2) 往重心方向挪（≈ +x），方向正好相反。
    const concave = r.polygon[3];
    assert.ok(Math.abs(concave.x - 3.9) < 1e-9 && Math.abs(concave.z - 1.9) < 1e-9, `concave ${JSON.stringify(concave)}`);
    // 对照：凸角 (6,2)（顶点 2）两边的内收方向相反，交点 (5.9, 1.9)。
    const convex = r.polygon[2];
    assert.ok(Math.abs(convex.x - 5.9) < 1e-9 && Math.abs(convex.z - 1.9) < 1e-9, `convex ${JSON.stringify(convex)}`);
  });

  it('line_datum: face:east 的宿主墙：内收量按面算（东面 0、西面 t），不是半厚', () => {
    // 宿主在 x=3，线别 face:east = 线在墙的东面，墙体全在线的西侧。房间在线西侧 → 房间在 west 侧 → 距离 = t = 0.2。
    const polygon: PlanPoint[] = [{ x: 0, z: 0 }, { x: 3, z: 0 }, { x: 3, z: 2 }, { x: 0, z: 2 }];
    const hosts = new Map<string, ClearHost>([
      ['n', host('n', 'ew', 0.12)],
      ['e', host('e', 'ns', 0.2, { line_datum: 'face:east' })],
      ['s', host('s', 'ew', 0.12)],
      ['w', host('w', 'ns', 0.12)],
    ]);
    const r = roomClearPolygon({ roomId: 'faceEast', polygon, edges: edgesOf(polygon, ['n', 'e', 's', 'w']), hosts });
    // 东边从 x=3 内收到 x=2.8（整厚 0.2），不是 2.9（半厚）。
    assert.ok(Math.abs(r.polygon[1].x - 2.8) < 1e-9, `east edge x ${r.polygon[1].x}`);
    assert.equal(r.edges[1].inset, 0.2); // 房间在线西侧 → 整厚，不是半厚
    assert.deepEqual(r.edges[1].states, ['hosted']);
    assert.ok(Math.abs(r.clearWidth - (3 - 0.2 - 0.06)) < 1e-9);
  });

  it('房间在 face:east 宿主墙的东侧：距离 0（线就是面）', () => {
    // 房间在 x>3 一侧（多边形在墙的东边），宿主线 x=3、face:east → 东面距离 0。
    const polygon: PlanPoint[] = [{ x: 3, z: 0 }, { x: 6, z: 0 }, { x: 6, z: 2 }, { x: 3, z: 2 }];
    const hosts = new Map<string, ClearHost>([
      ['n', host('n', 'ew', 0.12)],
      ['e', host('e', 'ns', 0.12)],
      ['s', host('s', 'ew', 0.12)],
      ['w', host('w', 'ns', 0.2, { line_datum: 'face:east' })],
    ]);
    const r = roomClearPolygon({ roomId: 'faceEastEast', polygon, edges: edgesOf(polygon, ['n', 'e', 's', 'w']), hosts });
    assert.equal(r.edges[3].inset, 0); // 房间在线东侧（线就是面）→ 0
    assert.ok(Math.abs(r.polygon[0].x - 3) < 1e-9);
  });

  it('缺宿主抛错，错误信息带房间 id 和边序号', () => {
    const polygon: PlanPoint[] = [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }];
    const hosts = new Map<string, ClearHost>([
      ['n', host('n', 'ew', 0.12)], ['e', host('e', 'ns', 0.12)], ['s', host('s', 'ew', 0.12)],
    ]);
    // 第 3 条边的宿主 'w' 不在 hosts 里
    assert.throws(
      () => roomClearPolygon({ roomId: 'no_host_room', polygon, edges: edgesOf(polygon, ['n', 'e', 's', 'w']), hosts }),
      (err: Error) => /no_host_room/.test(err.message) && /第 3 条边/.test(err.message) && /w/.test(err.message),
    );
    // edgeHosts 里直接给 undefined（第 1 条边）
    assert.throws(
      () => roomClearPolygon({ roomId: 'no_host_room2', polygon, edges: edgesOf(polygon, ['n', '', 's', 's']), hosts }),
      (err: Error) => /no_host_room2/.test(err.message) && /第 1 条边/.test(err.message),
    );
  });

  it('宿主缺 thickness 抛错，错误信息带房间 id 和边序号', () => {
    const polygon: PlanPoint[] = [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }];
    const hosts = new Map<string, ClearHost>([
      ['n', host('n', 'ew', 0.12)],
      ['e', { id: 'e', axis: 'ns', line_datum: 'centerline' }], // 缺 thickness
      ['s', host('s', 'ew', 0.12)],
      ['w', host('w', 'ns', 0.12)],
    ]);
    assert.throws(
      () => roomClearPolygon({ roomId: 'no_thick_room', polygon, edges: edgesOf(polygon, ['n', 'e', 's', 'w']), hosts }),
      (err: Error) => /no_thick_room/.test(err.message) && /第 1 条边/.test(err.message) && /thickness/.test(err.message),
    );
  });

  it('反向顶点顺序（面积 < 0）自动反转，结果相同', () => {
    const polygon: PlanPoint[] = [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }];
    const cw: PlanPoint[] = [...polygon].reverse();
    const hosts = new Map<string, ClearHost>([
      ['n', host('n', 'ew', 0.12)], ['e', host('e', 'ns', 0.2)], ['s', host('s', 'ew', 0.12)], ['w', host('w', 'ns', 0.12)],
    ]);
    // cw = [v4,v3,v2,v1] 的边序：(0,3)→(4,3)=south、(4,3)→(4,0)=east、(4,0)→(0,0)=north、(0,0)→(0,3)=west。
    const a = roomClearPolygon({ roomId: 'ccw', polygon, edges: edgesOf(polygon, ['n', 'e', 's', 'w']), hosts });
    // 段坐标跟着传入的多边形（cw）算；函数内部把 cw 反转回 ccw 时会同步反转 edges。
    const b = roomClearPolygon({ roomId: 'cw', polygon: cw, edges: edgesOf(cw, ['s', 'e', 'n', 'w']), hosts });
    assert.ok(Math.abs(a.clearWidth - b.clearWidth) < 1e-12 && Math.abs(a.clearDepth - b.clearDepth) < 1e-12);
  });
});

// ── 第一层：参照文件自检（用真实 survey/701_plan_reference.yaml）────────────────
// 任务书：「第一层 0 error」保留为真断言。不许 todo / skip，不许把期望值钉成实测值。

const referenceText = readFileSync('survey/701_plan_reference.yaml', 'utf-8');
const mapText = readFileSync('survey/701_plan_reference_map.yaml', 'utf-8');
// 与 verifier 入口同一文件、同一读法（js-yaml）；模型解析走 server/layout-resolver.ts（在 runPlanReference 内）。
const layoutYaml = parseYaml(readFileSync('config/layout/model-geometry.yaml', 'utf-8')) as VertexLayoutYaml;
const envelopeText = readFileSync('config/model/envelope/openings.yaml', 'utf-8');

describe('verify:plan-reference — 第一层：参照文件自检', () => {
  const report = runPlanReference({ referenceText, mapText, layoutYaml, envelopeText });

  it('参照文件自检 0 error', () => {
    assert.deepEqual(
      report.layer1.issues.filter((i) => i.level === 'error').map((i) => `${i.code} ${i.subject}: ${i.message}`),
      [],
    );
  });

  it('近似房间（entry_garden / elevator_shaft / north_platform）在第一层只出 warning，不出 error', () => {
    for (const room of APPROXIMATE_ROOMS) {
      const issues = report.layer1.issues.filter((i) => i.subject === room);
      assert.ok(issues.length > 0, `${room} 应有 issue（近似房间边上本来就没墙）`);
      assert.ok(issues.every((i) => i.level === 'warning'), `${room} 不该有 error：${JSON.stringify(issues)}`);
    }
  });

  it('guest_bath：每条边都有宿主，净尺寸与尺寸链对得上', () => {
    const reference = parsePlanReference(referenceText).reference;
    const hosts = referenceHosts(reference);
    const polygon = reference.rooms.guest_bath.centreline_polygon_mm;
    const classification = classifyEdges({ polygon, hosts, otherPolygons: [] });
    // #0 / #3 的前 50mm / 45mm 在宿主 span 外，是 T 形交接（墙角）→ corner；其余 hosted。
    assert.deepEqual(classification.map((c) => c.segments.map((sg) => sg.kind + (sg.kind === 'hosted' ? ':' + sg.hostId : ''))), [
      ['corner', 'hosted:w_gbath_north'], ['hosted:w_gbath_east'], ['hosted:w_gbath_door_wall'], ['corner', 'hosted:w_gbath_west'],
    ], JSON.stringify(classification));
    const r = roomClearPolygon({ roomId: 'guest_bath', polygon, edges: toEdgeInputs(classification, 'guest_bath'), hosts });
    assert.ok(Math.abs(r.clearWidth - 1470) <= 20, `clearWidth ${r.clearWidth}`);
    assert.ok(Math.abs(r.clearDepth - 2555) <= 20, `clearDepth ${r.clearDepth}`);
  });

  it('guest_bath 的 T 形交接 50mm 按 corner，净深对上尺寸链 2555（验收人裁定：hosted > corner > open）', () => {
    // #0 前 50mm（5390..5440）在 w_gbath_north 的 span 外、且被 bedroom_nw 的边反向覆盖——按字面规则是 open，
    // 但它端头相邻的边（#3、#1）都有宿主 → 是墙角，按 corner（不内收、由相邻内收线求交）。
    // 若误判 open，净轮廓在那 50mm 少内收 255mm，净深会算成 5435 而不是 2555。
    const reference = parsePlanReference(referenceText).reference;
    const hosts = referenceHosts(reference);
    const rooms = Object.entries(reference.rooms);
    const polys = rooms.map(([, r]) => r.centreline_polygon_mm);
    const polygon = reference.rooms.guest_bath.centreline_polygon_mm;
    const classification = classifyEdges({ polygon, hosts, otherPolygons: polys.filter((p) => p !== polygon) });
    assert.deepEqual(classification[0].segments.map((sg) => sg.kind), ['corner', 'hosted'], JSON.stringify(classification[0]));
    assert.deepEqual(classification[3].segments.map((sg) => sg.kind), ['corner', 'hosted'], JSON.stringify(classification[3]));
    const r = roomClearPolygon({ roomId: 'guest_bath', polygon, edges: toEdgeInputs(classification, 'guest_bath'), hosts });
    assert.ok(Math.abs(r.clearDepth - 2555) <= 20, `clearDepth 应对上尺寸链 2555，实际 ${r.clearDepth}`);
    assert.equal(r.polygon.length, 4, '矩形净轮廓，corner 不多出顶点');
  });

  it('走廊 / 客餐厅 X=7040、Z 5222.5..6635 共用的那条边整条按 open（不内收），不报 error', () => {
    // 两间的边在同一条线上反向覆盖、该段没有任何宿主（w_gbath_east 止于 5222.5）。整条 1412.5mm > 600、
    // 也不是 corner，按段分类应判 open——「open 的优先级高于伸出 span」。
    const reference = parsePlanReference(referenceText).reference;
    const hosts = referenceHosts(reference);
    const rooms = Object.entries(reference.rooms);
    const polys = rooms.map(([, r]) => r.centreline_polygon_mm);
    for (const [roomId, edgeIndex] of [['main_corridor', 3], ['living_dining', 13]] as const) {
      const polygon = reference.rooms[roomId].centreline_polygon_mm;
      const classification = classifyEdges({ polygon, hosts, otherPolygons: polys.filter((p) => p !== polygon) });
      const c = classification[edgeIndex];
      assert.equal(c.none, undefined, `${roomId} #${edgeIndex} 不该有未分类段：${JSON.stringify(c)}`);
      assert.deepEqual(c.segments, [{ kind: 'open', from: 5222.5, to: 6635 }], `${roomId} #${edgeIndex} 应整条 open`);
      // 不给邻间多边形时它就不是 open（1412.5mm > 600）——证明 open 来自「反向覆盖」而不是放宽。
      const alone = classifyEdges({ polygon, hosts, otherPolygons: [] })[edgeIndex];
      assert.ok(alone.none, `${roomId} #${edgeIndex} 没有邻间覆盖时应有未分类段：${JSON.stringify(alone)}`);
    }
  });

  it('厨房 / 生活阳台 Z 980..1800 的门洞口按 open；厨房净宽切片对上尺寸链 3365', () => {
    // X=7040 上 w_kit_west 止于 980、w_kit_west_part 起于 1800，中间 820mm 是现有门洞口；厨房 #3 与
    // 生活阳台 #1 在这一段反向覆盖 → open（不在端头、不是 corner）。净轮廓在此凹到中线，净多边形非矩形，
    // 走切片：区段 3365(0..980) 对上尺寸链 3365。
    const reference = parsePlanReference(referenceText).reference;
    const hosts = referenceHosts(reference);
    const rooms = Object.entries(reference.rooms);
    const polys = rooms.map(([, r]) => r.centreline_polygon_mm);
    for (const [roomId, edgeIndex] of [['kitchen', 3], ['balcony', 1]] as const) {
      const polygon = reference.rooms[roomId].centreline_polygon_mm;
      const classification = classifyEdges({ polygon, hosts, otherPolygons: polys.filter((p) => p !== polygon) });
      const c = classification[edgeIndex];
      assert.equal(c.none, undefined, `${roomId} #${edgeIndex} 不该有未分类段：${JSON.stringify(c)}`);
      assert.ok(c.segments.some((sg) => sg.kind === 'open' && sg.from === 980 && sg.to === 1800), `${roomId} #${edgeIndex} 应含 open[980..1800]：${JSON.stringify(c.segments)}`);
    }
    const polygon = reference.rooms.kitchen.centreline_polygon_mm;
    const classification = classifyEdges({ polygon, hosts, otherPolygons: polys.filter((p) => p !== polygon) });
    const r = roomClearPolygon({ roomId: 'kitchen', polygon, edges: toEdgeInputs(classification, 'kitchen'), hosts });
    assert.ok(r.polygon.length > 4, '厨房净多边形有错台，不是矩形');
    const slices = clearBySlices(r.polygon).x.filter((sg) => sg.range[1] - sg.range[0] >= 500);
    assert.ok(slices.some((sg) => Math.abs(sg.value - 3365) <= 20), `切片应含 3365：${JSON.stringify(slices)}`);
    assert.ok(Math.abs(r.clearWidth - 3465) <= 1, `外接净宽含门洞口那 100mm = 3465：${r.clearWidth}`);
  });

  it('洞口的 wall 存在、centre 与宽度两端都落在 span 内（参照文件 10 个洞口全过）', () => {
    const openingIssues = report.layer1.issues.filter((i) => i.code.startsWith('opening_'));
    assert.deepEqual(openingIssues, []);
  });
});

// ── 第二层：模型对参照 ─────────────────────────────────────────────────────

describe('verify:plan-reference — 第二层：模型对参照', () => {
  it('故意放偏 1m 的小夹具：校验器报出那条墙，差值约 1000mm', () => {
    const referenceText = [
      'version: 1',
      'frame: { to_model: { dx: 0, dz: 0 } }',
      'glass: {}',
      'walls:',
      '  w_east: { axis: ns, centre: 4000, thickness: 200, span: [0, 3000], kind: solid }',
      '  w_west: { axis: ns, centre: 0, thickness: 200, span: [0, 3000], kind: solid }',
      '  w_north: { axis: ew, centre: 0, thickness: 200, span: [0, 4000], kind: solid }',
      '  w_south: { axis: ew, centre: 3000, thickness: 200, span: [0, 4000], kind: solid }',
      'openings: {}',
      'rooms:',
      '  r1:',
      '    centreline_polygon_mm:',
      '      - [0, 0]',
      '      - [4000, 0]',
      '      - [4000, 3000]',
      '      - [0, 3000]',
      'clear:',
      '  r1: { x: [100, 3900], z: [100, 2900] }',
    ].join('\n');
    const mapText = 'walls: { w_east: [w_east], w_west: [w_west], w_north: [w_north], w_south: [w_south] }\nglass: {}\nopenings: {}\nrooms: { r1: r1 }';
    // 模型：东墙放偏 +1.0m（x=5.0 而不是 4.0），其余对齐。
    const layoutYaml = {
      version: '2.0', unit: 'm', scale: 0.001, origin: { x: 0, z: 0 },
      vertices: [
        { id: 'v_sw', x: 0, z: 0 }, { id: 'v_se', x: 5, z: 0 }, { id: 'v_ne', x: 5, z: 3 }, { id: 'v_nw', x: 0, z: 3 },
        { id: 'v_e_s', x: 5, z: 0 }, { id: 'v_e_n', x: 5, z: 3 },
      ],
      rooms: [{ id: 'r1', name: 'r1', boundary: ['v_sw', 'v_se', 'v_ne', 'v_nw'], height: 3, type: 'private' }],
      walls: [
        // 多边形 (0,0)→(4000,0) 那条边内部在 +z（南），所以 z=0 是北边、z=3000 是南边——与参照一致。
        { id: 'w_north', from: 'v_sw', to: 'v_se', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_east', from: 'v_se', to: 'v_ne', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_south', from: 'v_ne', to: 'v_nw', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_west', from: 'v_nw', to: 'v_sw', height: 3, thickness: 0.2, line_datum: 'centerline' },
      ],
    } as unknown as VertexLayoutYaml;
    const report = runPlanReference({ referenceText, mapText, layoutYaml });
    assert.equal(report.layer1.counts.errors, 0, '夹具参照文件自身应自洽');
    assert.equal(report.layer2.unmapped.length, 0, `夹具映射应全覆盖：${JSON.stringify(report.layer2.unmapped)}`);
    const east = report.layer2.rows.find((r) => r.kind === 'wall' && r.refId === 'w_east' && r.metric === 'X');
    assert.ok(east, `应有 w_east 的 X 行：${JSON.stringify(report.layer2.rows)}`);
    assert.equal(east.status, 'error');
    assert.ok(Math.abs(Number(east.delta) - 1000) < 1, `差值应约 +1000，实际 ${east.delta}`);
    // 其余三面墙的位置行都在容差内
    for (const id of ['w_west', 'w_north', 'w_south']) {
      const pos = report.layer2.rows.find((r) => r.kind === 'wall' && r.refId === id && (r.metric === 'X' || r.metric === 'Z'));
      assert.ok(pos && pos.status === 'ok', `${id} 位置应在容差内：${JSON.stringify(pos)}`);
    }
    // 房间净宽也跟着差 1000
    const room = report.layer2.rows.find((r) => r.kind === 'room' && r.metric === 'clearWidth');
    assert.ok(room && room.status === 'error' && Math.abs(Number(room.delta) - 1000) < 1, `净宽差应约 1000：${JSON.stringify(room)}`);
    // 第二层有 error → 退出码非零（verifier 入口按 counts.errors 设 exitCode）
    assert.ok(report.counts.errors > 0);
  });

  it('近似房间只出 warning，不出 error', () => {
    // 夹具：把参照房间改名成 entry_garden（APPROXIMATE_ROOMS 之一），墙照样放偏 1m。
    const referenceText = [
      'version: 1',
      'frame: { to_model: { dx: 0, dz: 0 } }',
      'glass: {}',
      'walls:',
      '  w_east: { axis: ns, centre: 4000, thickness: 200, span: [0, 3000], kind: solid }',
      '  w_west: { axis: ns, centre: 0, thickness: 200, span: [0, 3000], kind: solid }',
      '  w_north: { axis: ew, centre: 0, thickness: 200, span: [0, 4000], kind: solid }',
      '  w_south: { axis: ew, centre: 3000, thickness: 200, span: [0, 4000], kind: solid }',
      'openings: {}',
      'rooms:',
      '  entry_garden:',
      '    centreline_polygon_mm:',
      '      - [0, 0]',
      '      - [4000, 0]',
      '      - [4000, 3000]',
      '      - [0, 3000]',
      'clear:',
      '  entry_garden: { x: [100, 3900], z: [100, 2900] }',
    ].join('\n');
    const mapText = 'walls: { w_east: [w_east], w_west: [w_west], w_north: [w_north], w_south: [w_south] }\nglass: {}\nopenings: {}\nrooms: { entry_garden: r1 }';
    const layoutYaml = {
      version: '2.0', unit: 'm', scale: 0.001, origin: { x: 0, z: 0 },
      vertices: [{ id: 'v_sw', x: 0, z: 0 }, { id: 'v_se', x: 5, z: 0 }, { id: 'v_ne', x: 5, z: 3 }, { id: 'v_nw', x: 0, z: 3 }],
      rooms: [{ id: 'r1', name: 'r1', boundary: ['v_sw', 'v_se', 'v_ne', 'v_nw'], height: 3, type: 'private' }],
      walls: [
        { id: 'w_north', from: 'v_sw', to: 'v_se', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_east', from: 'v_se', to: 'v_ne', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_south', from: 'v_ne', to: 'v_nw', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_west', from: 'v_nw', to: 'v_sw', height: 3, thickness: 0.2, line_datum: 'centerline' },
      ],
    } as unknown as VertexLayoutYaml;
    const report = runPlanReference({ referenceText, mapText, layoutYaml });
    const roomIssues = report.layer2.issues.filter((i) => i.code.startsWith('room_'));
    assert.ok(roomIssues.length > 0, '近似房间也应有差异 issue（只是级别是 warning）');
    assert.ok(roomIssues.every((i) => i.level === 'warning'), `近似房间只能 warning：${JSON.stringify(roomIssues)}`);
    const roomRows = report.layer2.rows.filter((r) => r.kind === 'room');
    assert.ok(roomRows.every((r) => r.status !== 'error'), `近似房间的行不能是 error：${JSON.stringify(roomRows)}`);
  });

  it('模型房间中线的冗余共线顶点先规范化，T 形端头按 corner 段丢弃', () => {
    const referenceText = [
      'version: 1',
      'frame: { to_model: { dx: 0, dz: 0 } }',
      'glass: {}',
      'walls:',
      '  w_north: { axis: ew, centre: 0, thickness: 200, span: [0, 4000], kind: solid }',
      '  w_east: { axis: ns, centre: 4000, thickness: 200, span: [0, 3000], kind: solid }',
      '  w_south: { axis: ew, centre: 3000, thickness: 200, span: [0, 4000], kind: solid }',
      '  w_west: { axis: ns, centre: 0, thickness: 200, span: [0, 2800], kind: solid }',
      'openings: {}',
      'rooms:',
      '  r1:',
      '    centreline_polygon_mm: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]]',
      'clear:',
      '  r1: { x: [100, 3900], z: [100, 2900] }',
    ].join('\n');
    const mapText = 'walls: { w_north: [w_north], w_east: [w_east], w_south: [w_south], w_west: [w_west] }\nglass: {}\nopenings: {}\nrooms: { r1: r1 }';
    const layoutYaml = {
      version: '2.0', unit: 'm', scale: 0.001, origin: { x: 0, z: 0 },
      vertices: [
        { id: 'v_sw', x: 0, z: 0 }, { id: 'v_se', x: 4, z: 0 }, { id: 'v_ne', x: 4, z: 3 },
        { id: 'v_nw', x: 0, z: 3 }, { id: 'v_mid', x: 0, z: 2.8 },
      ],
      rooms: [{ id: 'r1', name: 'r1', boundary: ['v_sw', 'v_se', 'v_ne', 'v_nw', 'v_mid'], height: 3, type: 'private' }],
      walls: [
        { id: 'w_north', from: 'v_sw', to: 'v_se', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_east', from: 'v_se', to: 'v_ne', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_south', from: 'v_ne', to: 'v_nw', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_west', from: 'v_mid', to: 'v_sw', height: 3, thickness: 0.2, line_datum: 'centerline' },
      ],
    } as unknown as VertexLayoutYaml;
    const report = runPlanReference({ referenceText, mapText, layoutYaml });
    assert.equal(report.layer1.counts.errors, 0, JSON.stringify(report.layer1.issues));
    assert.equal(report.layer2.counts.errors, 0, JSON.stringify(report.layer2.issues));
    const width = report.layer2.rows.find((r) => r.kind === 'room' && r.metric === 'clearWidth');
    assert.ok(width && width.status === 'ok', JSON.stringify(width));
  });

  it('模型两间之间无墙的共用边按反向覆盖判 open，不报未宿主', () => {
    const referenceText = [
      'version: 1',
      'frame: { to_model: { dx: 0, dz: 0 } }',
      'glass: {}',
      'walls:',
      '  w_north: { axis: ew, centre: 0, thickness: 200, span: [0, 8000], kind: solid }',
      '  w_east: { axis: ns, centre: 8000, thickness: 200, span: [0, 3000], kind: solid }',
      '  w_south: { axis: ew, centre: 3000, thickness: 200, span: [0, 8000], kind: solid }',
      '  w_west: { axis: ns, centre: 0, thickness: 200, span: [0, 3000], kind: solid }',
      'openings: {}',
      'rooms:',
      '  r1:',
      '    centreline_polygon_mm: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]]',
      '  r2:',
      '    centreline_polygon_mm: [[4000, 0], [8000, 0], [8000, 3000], [4000, 3000]]',
      'clear:',
      '  r1: { x: [100, 4000], z: [100, 2900] }',
      '  r2: { x: [4000, 7900], z: [100, 2900] }',
    ].join('\n');
    const mapText = 'walls: { w_north: [w_north], w_east: [w_east], w_south: [w_south], w_west: [w_west] }\nglass: {}\nopenings: {}\nrooms: { r1: r1, r2: r2 }';
    const layoutYaml = {
      version: '2.0', unit: 'm', scale: 0.001, origin: { x: 0, z: 0 },
      vertices: [
        { id: 'v_sw', x: 0, z: 0 }, { id: 'v_mid_s', x: 4, z: 0 }, { id: 'v_se', x: 8, z: 0 },
        { id: 'v_ne', x: 8, z: 3 }, { id: 'v_mid_n', x: 4, z: 3 }, { id: 'v_nw', x: 0, z: 3 },
      ],
      rooms: [
        { id: 'r1', name: 'r1', boundary: ['v_sw', 'v_mid_s', 'v_mid_n', 'v_nw'], height: 3, type: 'private' },
        { id: 'r2', name: 'r2', boundary: ['v_mid_s', 'v_se', 'v_ne', 'v_mid_n'], height: 3, type: 'private' },
      ],
      walls: [
        { id: 'w_north', from: 'v_sw', to: 'v_se', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_east', from: 'v_se', to: 'v_ne', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_south', from: 'v_ne', to: 'v_nw', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_west', from: 'v_nw', to: 'v_sw', height: 3, thickness: 0.2, line_datum: 'centerline' },
      ],
    } as unknown as VertexLayoutYaml;
    const report = runPlanReference({ referenceText, mapText, layoutYaml });
    assert.equal(report.layer1.counts.errors, 0, JSON.stringify(report.layer1.issues));
    assert.equal(report.layer2.counts.errors, 0, JSON.stringify(report.layer2.issues));
    assert.ok(!report.layer2.issues.some((i) => i.code === 'model_room_clear_unresolved'), JSON.stringify(report.layer2.issues));
  });

  it('模型非矩形净轮廓按主体切片比尺寸链，不拿门洞口撑大的外接宽度误报', () => {
    const referenceText = [
      'version: 1',
      'frame: { to_model: { dx: 0, dz: 0 } }',
      'glass: {}',
      'walls:',
      '  w_north: { axis: ew, centre: 0, thickness: 200, span: [0, 4000], kind: solid }',
      '  w_east: { axis: ns, centre: 4000, thickness: 200, span: [0, 3000], kind: solid }',
      '  w_south: { axis: ew, centre: 3000, thickness: 200, span: [0, 4000], kind: solid }',
      '  w_west_n: { axis: ns, centre: 0, thickness: 200, span: [0, 980], kind: solid }',
      '  w_west_s: { axis: ns, centre: 0, thickness: 200, span: [1800, 3000], kind: solid }',
      '  w_balc_west: { axis: ns, centre: -1000, thickness: 200, span: [980, 1800], kind: solid }',
      '  w_balc_north: { axis: ew, centre: 980, thickness: 200, span: [-1000, 0], kind: solid }',
      '  w_balc_south: { axis: ew, centre: 1800, thickness: 200, span: [-1000, 0], kind: solid }',
      'openings: {}',
      'rooms:',
      '  r1:',
      '    centreline_polygon_mm: [[0, 0], [4000, 0], [4000, 3000], [0, 3000]]',
      '  r2:',
      '    centreline_polygon_mm: [[-1000, 980], [0, 980], [0, 1800], [-1000, 1800]]',
      'clear:',
      '  r1: { x: [100, 3900], z: [100, 2900] }',
      '  r2: { x: [-900, 0], z: [1080, 1700] }',
    ].join('\n');
    const mapText = [
      'walls: { w_north: [w_north], w_east: [w_east], w_south: [w_south], w_west_n: [w_west_n], w_west_s: [w_west_s], w_balc_west: [w_balc_west], w_balc_north: [w_balc_north], w_balc_south: [w_balc_south] }',
      'glass: {}', 'openings: {}', 'rooms: { r1: r1, r2: r2 }',
    ].join('\n');
    const layoutYaml = {
      version: '2.0', unit: 'm', scale: 0.001, origin: { x: 0, z: 0 },
      vertices: [
        { id: 'v_sw', x: 0, z: 0 }, { id: 'v_se', x: 4, z: 0 }, { id: 'v_ne', x: 4, z: 3 },
        { id: 'v_nw', x: 0, z: 3 }, { id: 'v_gap_s', x: 0, z: 1.8 }, { id: 'v_gap_n', x: 0, z: 0.98 },
        { id: 'v_bnw', x: -1, z: 0.98 }, { id: 'v_bne', x: 0, z: 0.98 },
        { id: 'v_bse', x: 0, z: 1.8 }, { id: 'v_bsw', x: -1, z: 1.8 },
      ],
      rooms: [
        { id: 'r1', name: 'r1', boundary: ['v_sw', 'v_se', 'v_ne', 'v_nw', 'v_gap_s', 'v_gap_n'], height: 3, type: 'private' },
        { id: 'r2', name: 'r2', boundary: ['v_bnw', 'v_bne', 'v_bse', 'v_bsw'], height: 3, type: 'private' },
      ],
      walls: [
        { id: 'w_north', from: 'v_sw', to: 'v_se', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_east', from: 'v_se', to: 'v_ne', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_south', from: 'v_ne', to: 'v_nw', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_west_n', from: 'v_gap_n', to: 'v_sw', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_west_s', from: 'v_nw', to: 'v_gap_s', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_balc_west', from: 'v_bsw', to: 'v_bnw', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_balc_north', from: 'v_bnw', to: 'v_bne', height: 3, thickness: 0.2, line_datum: 'centerline' },
        { id: 'w_balc_south', from: 'v_bse', to: 'v_bsw', height: 3, thickness: 0.2, line_datum: 'centerline' },
      ],
    } as unknown as VertexLayoutYaml;
    const report = runPlanReference({ referenceText, mapText, layoutYaml });
    assert.equal(report.layer1.counts.errors, 0, JSON.stringify(report.layer1.issues));
    assert.equal(report.layer2.counts.errors, 0, JSON.stringify(report.layer2.issues));
    const width = report.layer2.rows.find((r) => r.kind === 'room' && r.refId === 'r1' && r.metric === 'clearWidth');
    assert.ok(width && width.status === 'ok' && Number(width.model) === 3800, JSON.stringify(width));
  });

  it('映射 null 的参照 id 进 unmapped 并计 error；kind: new 只记「模型里还没有」不计 error', () => {
    const report = runPlanReference({ referenceText, mapText, layoutYaml, envelopeText });
    // 真实映射已全量重对：没有 null，也没有未登记项。
    assert.deepEqual(report.layer2.unmapped, []);
    // kind: new 的 2 墙 + 2 洞口只进 pending，不计 error。
    assert.equal(report.layer2.pending.length, 4);
    for (const p of report.layer2.pending) assert.ok(/新砌|kind: new|w_st_north|w_mb_door_jamb/.test(p), p);
    // null 行为用合成映射证明：写 null 的参照 id 必须显形为 error，不能静默跳过。
    const withNull = mapText.replace('w_ent_west: [w_ent_west]', 'w_ent_west: null');
    const nullReport = runPlanReference({ referenceText, mapText: withNull, layoutYaml, envelopeText });
    assert.ok(nullReport.layer2.unmapped.some((u) => u.kind === 'wall' && u.refId === 'w_ent_west' && u.reason.includes('null')), JSON.stringify(nullReport.layer2.unmapped));
    assert.ok(nullReport.layer2.issues.some((i) => i.code === 'unmapped' && i.subject === 'w_ent_west'));
  });

  it('真实模型对真实参照：第二层 0 error，所有墙/玻璃/洞口/房间尺寸链都在容差内', () => {
    const report = runPlanReference({ referenceText, mapText, layoutYaml, envelopeText });
    assert.equal(report.layer2.counts.errors, 0, JSON.stringify(report.layer2.issues));
    assert.deepEqual(report.layer2.unmapped, []);
    assert.ok(report.layer2.rows.every((r) => r.status === 'ok'), JSON.stringify(report.layer2.rows.filter((r) => r.status !== 'ok')));
    assert.ok(!report.layer2.issues.some((i) => i.code === 'model_room_clear_unresolved'), '房间净轮廓必须能解算，不能靠跳过');
    // 映射文件自校验：当前映射文件干净。
    assert.deepEqual(report.layer2.issues.filter((i) => i.code.startsWith('map_')), []);
    // 当前三道未映射围护线都已在 model_walls_untracked 显式豁免；已映射墙不该出现在 untracked 里。
    const untracked = report.layer2.issues.filter((i) => i.code === 'model_wall_untracked').map((i) => i.subject);
    assert.deepEqual(untracked, []);
  });

  // ── 复核 finding 的回归用例 ─────────────────────────────────────────────

  it('finding 4：参照文件顶层键写错 / 整段缺失 → 第一层 error（不许 ?? {} 静默吞掉）', () => {
    for (const [from, to] of [['rooms', 'room'], ['openings', 'opening'], ['glass', 'glas'], ['walls', 'wallz']]) {
      const t = referenceText.replace(new RegExp(`^${from}:`, 'm'), `${to}:`);
      const report = runPlanReference({ referenceText: t, mapText, layoutYaml, envelopeText });
      const schema = report.layer1.issues.filter((i) => i.code === 'reference_schema');
      assert.ok(schema.length > 0 && schema.some((i) => i.message.includes(from)), `${from}→${to} 应报 schema error：${JSON.stringify(report.layer1.issues.map((i) => i.message))}`);
      assert.ok(report.layer1.counts.errors > 0);
    }
    // 条目缺必填字段也报
    const t = referenceText.replace(/^(\s+w_be_north:\n(?:\s+\S.*\n)*?\s+thickness: )\d+(\n)/m, '$1$2');
    const report = runPlanReference({ referenceText: t, mapText, layoutYaml, envelopeText });
    assert.ok(report.layer1.issues.some((i) => i.code === 'reference_schema' && i.message.includes('w_be_north') && i.message.includes('thickness')), JSON.stringify(report.layer1.issues.filter((i) => i.code === 'reference_schema').map((i) => i.message)));
  });

  it('finding 10：映射写模型里不存在的 id / 映射 key 在参照里不存在 → error', () => {
    const m = mapText.replace('w_ent_west: [w_ent_west]', 'w_ent_west: [w_ent_west, phantom_wall]');
    const r = runPlanReference({ referenceText, mapText: m, layoutYaml, envelopeText });
    assert.ok(r.layer2.issues.some((i) => i.code === 'map_model_unknown' && i.message.includes('phantom_wall')), JSON.stringify(r.layer2.issues.filter((i) => i.code.startsWith('map_'))));
    const m2 = mapText.replace('walls:\n', 'walls:\n  nonexistent_ref: [w_ent_west]\n');
    const r2 = runPlanReference({ referenceText, mapText: m2, layoutYaml, envelopeText });
    assert.ok(r2.layer2.issues.some((i) => i.code === 'map_ref_unknown' && i.subject === 'nonexistent_ref'));
    // 去掉显式豁免后，未映射墙必须点名；保留豁免时不再报——豁免是映射文件里的明确声明。
    const withoutExemption = mapText.replace(/^  - w_ent_east.*\n/m, '');
    const r3 = runPlanReference({ referenceText, mapText: withoutExemption, layoutYaml, envelopeText });
    assert.ok(r3.layer2.issues.some((i) => i.code === 'model_wall_untracked' && i.subject === 'w_ent_east'), JSON.stringify(r3.layer2.issues.filter((i) => i.code === 'model_wall_untracked')));
    const withExemption = runPlanReference({ referenceText, mapText, layoutYaml, envelopeText });
    assert.ok(!withExemption.layer2.issues.some((i) => i.code === 'model_wall_untracked' && i.subject === 'w_ent_east'));
  });

  it('finding 5：每道现有实体墙至少是一个房间边的宿主；待拆内隔墙显形为 warning', () => {
    const report = runPlanReference({ referenceText, mapText, layoutYaml, envelopeText });
    const notHosted = report.layer1.issues.filter((i) => i.code === 'wall_not_hosted_by_any_room');
    // 真实参照里只有两道待拆薄隔墙 A/B 不是任何边的宿主，且都是 warning（不是 error）
    assert.deepEqual(notHosted.map((i) => `${i.subject}:${i.level}`).sort(), ['w_part_a:warning', 'w_part_b:warning']);
    // 把一道 solid 墙的 centre 挪到没有房间边经过的地方 → 它不再是任何边的宿主 → error
    const t = referenceText.replace(/^(  w_nw_south:\n    axis: ew\n    centre: )5177\.5/m, '$19999.5');
    const r = runPlanReference({ referenceText: t, mapText, layoutYaml, envelopeText });
    assert.ok(r.layer1.issues.some((i) => i.code === 'wall_not_hosted_by_any_room' && i.subject === 'w_nw_south' && i.level === 'error'), JSON.stringify(r.layer1.issues.map((i) => `${i.code} ${i.subject}`)));
  });

  it('finding 9：envelope 只有 sliding_door_run 算开敞边，curtain / shower_screen 不算', () => {
    assert.deepEqual([...ENVELOPE_OPEN_TYPES], ['sliding_door_run']);
    // 真实 envelope 里带 points 的 8 个 element 只有 1 个是开敞类型
    const all = parseEnvelopeOpenings(envelopeText).filter((e) => e.points);
    assert.equal(all.length, 8);
    assert.equal(all.filter((e) => ENVELOPE_OPEN_TYPES.has(e.type)).length, 1);
  });
});
