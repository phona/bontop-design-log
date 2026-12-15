import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProjectDxf, DXF_LAYERS, type ProjectDxfInput } from '../../shared/dxf/project-dxf.js';
import type { SceneElement } from '../../shared/types.js';

// 2026-11-30 起导出含 SOLID（剪力墙填充 / 流向箭头）：解析器须识别，否则其组码漏进相邻实体。
const DXF_ENTITY_TYPES = new Set(['LINE', 'CIRCLE', 'ARC', 'TEXT', 'SOLID']);

function parseEntities(dxf: string): Array<Record<string, string>> {
  const lines = dxf.split('\n').map((line) => line.trim());
  const pairs: Array<[number, string]> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    pairs.push([Number(lines[i]), lines[i + 1]]);
  }
  const entities: Array<Record<string, string>> = [];
  let inEntities = false;
  let current: Record<string, string> | undefined;
  for (const [code, value] of pairs) {
    if (code === 0) {
      if (value === 'ENDSEC') { inEntities = false; continue; }
      if (inEntities && DXF_ENTITY_TYPES.has(value)) {
        if (current) entities.push(current);
        current = { type: value };
      }
      continue;
    }
    if (code === 2 && value === 'ENTITIES') { inEntities = true; continue; }
    if (!inEntities || !current) continue;
    current[String(code)] = value;
  }
  if (current) entities.push(current);
  return entities;
}

function linesOn(entities: Array<Record<string, string>>, layer: string): Array<Array<number>> {
  return entities
    .filter((e) => e.type === 'LINE' && e['8'] === layer)
    .map((e) => [Number(e['10']), Number(e['20']), Number(e['11']), Number(e['21'])]);
}

/** 墙体断言用：按坐标排序后比较（面线 / 封头的写出顺序是实现细节，不是口径）。 */
function sortedLines(entities: Array<Record<string, string>>, layer: string): Array<Array<number>> {
  const canonical = (l: number[]): number[] => {
    const fwd = `${l[0]},${l[1]},${l[2]},${l[3]}`;
    const rev = `${l[2]},${l[3]},${l[0]},${l[1]}`;
    return fwd <= rev ? l : [l[2], l[3], l[0], l[1]];
  };
  return linesOn(entities, layer).map(canonical).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
}

/** 测试户型：北墙 y=0 处 4m 墙（x 0→4），中点 0.9m 门洞；南面 2m×2m 房间。 */
// 墙元素夹具带 thickness/line_datum（2026-11-29 阶段 1）：洞口封头线按宿主墙厚度解算
//（shared/wall-faces.ts），无声明的墙 fail-closed 拒解；0.12 + centerline 下封头仍 ±60mm，
// DXF 逐字节不变。
const wall: Extract<SceneElement, { type: 'wall' }> = {
  type: 'wall',
  id: 'w_north',
  x1: 0, z1: 0, x2: 4, z2: 0,
  thickness: 0.12,
  line_datum: 'centerline',
  openings: [{ id: 'op_door', type: 'door', x: 2, z: 0, width: 0.9, height: 2.1, swing: 'inward', hinge: 'start' }],
};

/** baseInput 的贴砖带（S4 起住在墙对象 finish.tile_bands[0]）。 */
function tileBand(input: ProjectDxfInput): { id: string; room: string; along: [number, number]; bottom?: number; height?: number } {
  const wall = input.house.sceneElements!.find((element) => element.type === 'wall') as Extract<SceneElement, { type: 'wall' }>;
  const band = wall.finish?.tile_bands?.[0];
  if (!band) throw new Error('fixture 丢了 finish.tile_bands[0]');
  return band;
}

function baseInput(): ProjectDxfInput {
  return {
    house: {
      rooms: [{ id: 'living', name: '客厅', x: 2, z: 1, width: 4, depth: 2, height: 2.8, type: 'public' }],
      furnishings: {},
      electrical: [
        { id: 's1', room: 'living', type: 'socket', x: 0.3, z: 0.5 },
        { id: 'sw1', room: 'living', type: 'switch', x: 1, z: 0.2 },
        { id: 'dl1', room: 'living', type: 'downlight', x: 2, z: 1.5 },
      ],
      ceilingZones: [{ id: 'ceil_drop', room: 'living', type: 'drop', thickness: 0.08, area: [0, 0, 4, 2] }],
      sceneElements: [
        // 拷贝模块级 wall：测试会就地改 segments/openings/finish，共享对象会跨测试泄漏
        // 面层配方（issue #98 第三阶段 S4）：贴砖带是墙对象自己的 finish.tile_bands，
        // 不再是平级 wall_region 元素——DXF 出图改按墙归组（实体集合与几何口径不变）。
        { ...wall, openings: wall.openings?.map((opening) => ({ ...opening })), finish: { tile_bands: [{ id: 'tile_n', room: 'living', along: [0, 2], bottom: 0, height: 2.4 }] } },
        { type: 'floor_region', id: 'floor_living', points: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 2 }, { x: 0, z: 2 }] },
      ] as SceneElement[],
    },
  };
}

test('project-dxf: 坐标映射唯一口径 local (1,-2)m → DXF (1000,2000)mm', () => {
  const result = buildProjectDxf({
    house: { rooms: [], furnishings: {}, electrical: [], ceilingZones: [], sceneElements: [{ type: 'wall', id: 'w', x1: 1, z1: -2, x2: 2, z2: -2, thickness: 0.12, line_datum: 'centerline' }] },
  });
  const lines = sortedLines(parseEntities(result.dxf), DXF_LAYERS.WALL[0]);
  // 2026-11-30 墙画双面线：两条面线 y = 2000 ± 60（thickness 0.12），x 仍 1000→2000——toDxf 口径不变；
  // 两端各一条封头横跨墙厚
  assert.deepEqual(lines, [[1000, 1940, 1000, 2060], [1000, 1940, 2000, 1940], [1000, 2060, 2000, 2060], [2000, 1940, 2000, 2060]]);
});

test('project-dxf: 墙被门洞切开为两段，洞口封头在 A-OPENING', () => {
  const result = buildProjectDxf(baseInput());
  const entities = parseEntities(result.dxf);
  const wallLines = sortedLines(entities, DXF_LAYERS.WALL[0]);
  // 门洞 [1.55, 2.45]，墙切成 [0,1.55] 与 [2.45,4]；2026-11-30 起双面线（y = ±60），每侧两段；
  // 复核修复：有门洞的墙两端也画封头（墙收口不取决于有没有门），即 x=0/4000 各一条竖线
  assert.deepEqual(wallLines, [[0, -60, 0, 60], [0, -60, 1550, -60], [0, 60, 1550, 60], [2450, -60, 4000, -60], [2450, 60, 4000, 60], [4000, -60, 4000, 60]]);
  const caps = linesOn(entities, DXF_LAYERS.OPENING[0]);
  // 两个洞口端点、各两条封头线
  assert.equal(caps.length, 4);
  assert.ok(caps.every(([x]) => x === 1550 || x === 2450));
});

test('project-dxf: 电气按 type 分层（socket→E-POWER / switch→E-SWITCH / downlight→E-LIGHT）', () => {
  const result = buildProjectDxf(baseInput());
  assert.equal(result.stats[DXF_LAYERS.E_POWER[0]], 2); // 圆 + 文字
  assert.equal(result.stats[DXF_LAYERS.E_SWITCH[0]], 2);
  assert.equal(result.stats[DXF_LAYERS.E_LIGHT[0]], 2);
});

test('project-dxf: wall_region 沿墙插值出子线段（along [0,2] → x 0~2000mm）', () => {
  const result = buildProjectDxf(baseInput());
  const tileLines = linesOn(parseEntities(result.dxf), DXF_LAYERS.WFIN_TILE[0]);
  assert.deepEqual(tileLines, [[0, 0, 2000, 0]]);
});

test('project-dxf: 饰面标注用声明的顶标高（height 是顶标高不是带高，codex 审 blocking）', () => {
  const input = baseInput();
  tileBand(input).bottom = 0.77;
  tileBand(input).height = 1.10;
  const result = buildProjectDxf(input);
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.WFIN_TILE[0]);
  assert.ok(texts.some((e) => e['1'] === 'tile_n [living] 0.77~1.10m'), JSON.stringify(texts.map((e) => e['1'])));
});

test('project-dxf: wall_run 实体墙进 A-WALL（开放折线 + 高度标注，codex 审 blocking）', () => {
  const input = baseInput();
  input.house.sceneElements!!.push({ type: 'wall_run', id: 'vanity_halfwall', points: [{ x: 1, z: 2 }, { x: 1, z: 3 }], height: 1.05, thickness: 0.12, line_datum: 'centerline' } as SceneElement);
  const result = buildProjectDxf(input);
  const entities = parseEntities(result.dxf);
  // 两点 wall_run（不闭合）：2026-11-30 起双面线 x = 1000 ± 60 + 两端封头；原墙切分段在其前
  // 原墙（有门洞）：面线 4 条、无封头；wall_run：面线 2 + 封头 2 —— 按坐标过滤出 wall_run 的 4 条
  const runLines = sortedLines(entities, DXF_LAYERS.WALL[0]).filter((l) => l[0] >= 900 && l[0] <= 1100 && l[1] <= -1900 && l[3] <= -1900);
  assert.deepEqual(runLines, [[940, -2000, 940, -3000], [1060, -3000, 940, -3000], [1060, -2000, 940, -2000], [1060, -2000, 1060, -3000]]);
  assert.ok(entities.some((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.WALL[0] && e['1'] === 'vanity_halfwall H1.05'));
});

test('project-dxf: wall_region along 超出墙长 → 显形告警不导出（与 3D unsupported 同口径）', () => {
  const input = baseInput();
  tileBand(input).along = [0, 5];
  const result = buildProjectDxf(input);
  assert.ok(result.warnings.some((w) => w.includes('tile_n') && w.includes('超出墙')));
  assert.equal(result.stats[DXF_LAYERS.WFIN_TILE[0]], undefined);
});

test('project-dxf: 带 segments 细分的墙，wall_region 沿折线链插值（不按主线直插）', () => {
  const input = baseInput();
  // 墙拆成两段细分：0→1m 与 1→4m（几何共线，插值结果应与主线一致）；把第二段整体平移 1m 南
  // 制造折线差异：along [3,4] 应落在平移后的第二段上，而不是主线直插位置。
  (input.house.sceneElements![0] as Extract<SceneElement, { type: 'wall' }>).segments = [
    { x1: 0, z1: 0, x2: 1, z2: 0 },
    { x1: 1, z1: 1, x2: 4, z2: 1 },
  ];
  tileBand(input).along = [3, 4];
  const result = buildProjectDxf(input);
  const tileLines = linesOn(parseEntities(result.dxf), DXF_LAYERS.WFIN_TILE[0]);
  // 链：段1 (0,0)→(1,0) 长 1；段2 (1,1)→(4,1) 长 3。along 3 → 段2 上 (3,1)，along 4 → (4,1)。
  // 主线直插会得 (3,0)/(4,0)（y=0），折线链插值得 (3,1)/(4,1)（y=-1000）——断言区分两者。
  assert.deepEqual(tileLines, [[3000, -1000, 4000, -1000]]);
});

// 面层配方下沉（2026-11-07 issue #98 第三阶段 S4）后，「贴砖带引用不存在的墙」这个失效模式
// **结构上不存在了**——带就住在墙对象里，宿主即墙，没有第二处墙 id 可写错（原 wall_region
// 的 wall: 字段随类型一起退场）。仍按墙 id 引用的只剩 skirting_region，用例改为守它。
test('project-dxf: skirting_region 引用不存在的墙 → warning 显形，不抛', () => {
  const input = baseInput();
  input.house.sceneElements!.push({ type: 'skirting_region', id: 'sk_bad', wall: 'w_missing', room: 'living', along: [0, 1], height: 0.1 });
  const result = buildProjectDxf(input);
  assert.ok(result.warnings.some((w) => w.includes('w_missing')));
  assert.equal(result.stats[DXF_LAYERS.SKIRT[0]], undefined);
});

// hinged_glass_door 两个导出用例已随 issue #98 第三阶段 S1 删除（overlay 0 元素死类型，
// project-dxf 的绘制分支同步退场）。

test('project-dxf: plumbing / mep 缺失时图层为空 + warning；给足时落到 P-POINTS / M-ROUTE', () => {
  const without = buildProjectDxf(baseInput());
  assert.ok(without.warnings.some((w) => w.startsWith('plumbing:')));
  assert.ok(without.warnings.some((w) => w.startsWith('mep:')));
  assert.equal(without.stats[DXF_LAYERS.P_POINTS[0]], undefined);
  assert.equal(without.stats[DXF_LAYERS.M_ROUTE[0]], undefined);

  const withAll = buildProjectDxf({
    ...baseInput(),
    plumbing: [{ id: 'p_cold', room: 'living', type: 'water_in_cold' as never, x: 3, z: 1.5 }],
    mep: {
      coordination: {
        version: '1', status: 'ok',
        layers: {},
        routes: [{ id: 'r1', layer: 'condensate' as never, status: 'confirmed' as never, from: { x: 1, z: 1 }, to: { x: 3, z: 1 }, via: [] }],
        junctions: [],
      } as never,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] } as never,
    },
  });
  // 2026-12-15 起带房间名后文字变宽（"p_cold 客厅 water_in_cold"）：与 dl1 的灯位文字行重叠，
  // TextLayout 只许竖排避让（POINT_LABEL_OPTIONS maxHorizontalMm=0）→ 文字上移一档并补 1 条引线，
  // 故 P-POINTS = 圈 1 + 文字 1 + 引线 1 = 3（原 2 = 圈 + 文字）。
  assert.equal(withAll.stats[DXF_LAYERS.P_POINTS[0]], 3);
  // 路由折线一段 + 标注文字一条 = 2 个实体；2026-11-30 起正式路线按专业进子图层（冷凝水 → M-ROUTE-C）
  assert.equal(withAll.stats[DXF_LAYERS.M_ROUTE[0]], undefined);
  assert.equal(withAll.stats['M-ROUTE-C'], 2);
});

test('project-dxf: 候选/需求示意管路隔离到 M-CAND 并告警，不进 M-ROUTE（codex 审 blocking）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    mep: {
      coordination: {
        version: '1', status: 'ok',
        layers: {},
        routes: [
          { id: 'r_phys', layer: 'condensate' as never, status: 'confirmed' as never, from: { x: 1, z: 1 }, to: { x: 3, z: 1 }, via: [] },
          { id: 'r_cand', layer: 'condensate' as never, status: 'pending' as never, route_kind: 'candidate', from: { x: 0, z: 0 }, to: { x: 2, z: 0 }, via: [] },
        ],
        junctions: [],
      } as never,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] } as never,
    },
  });
  // 2026-11-30 起路线按专业进子图层：正式 M-ROUTE-C、候选 M-CAND-C；设备点层 M-ROUTE / M-CAND 不再有路线本体
  assert.equal(result.stats[DXF_LAYERS.M_ROUTE[0]], undefined);
  assert.equal(result.stats[DXF_LAYERS.M_CAND[0]], undefined);
  assert.equal(result.stats['M-ROUTE-C'], 2); // 只有 r_phys
  assert.equal(result.stats['M-CAND-C'], 2); // r_cand 折线 + 标注
  assert.ok(result.warnings.some((w) => w.includes('r_cand') && w.includes('M-CAND-C')));
  // 「候选-非放线依据」不再逐条拖在路线文字后，改由图层名 + 图例（D-LEGEND）表达
  const candTexts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === 'M-CAND-C');
  // 夹具无 diameter / 标高 → 文字就是编号本身
  assert.deepEqual(candTexts.map((e) => e['1']), ['r_cand']);
  assert.ok(!candTexts.some((e) => (e['1'] ?? '').includes('非放线依据')));
  const legend = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.D_LEGEND[0]);
  assert.ok(legend.some((e) => (e['1'] ?? '').includes('候选图层非放线依据')));
});

test('project-dxf: 内机 anchor 经 ref:ceiling 解析进 M-HVAC；正式 anchor 断引用 fail-closed（issue #195 第 3 条）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    mep: {
      coordination: { version: '1', status: 'ok', layers: {}, routes: [], junctions: [] } as never,
      sources: {
        electrical: [], plumbing: [], outdoor: [],
        ceiling: [{ id: 'ac_living', room: 'living', type: 'ac_indoor' as never, x: 10.3, z: 4.75 } as never],
        hvacAnchors: [
          { id: 'indoor_living', status: 'confirmed' as never, system: 'refrigerant' as never, ref: { source: 'ceiling', id: 'ac_living' } } as never,
          { id: 'indoor_lost', status: 'confirmed' as never, system: 'refrigerant' as never, ref: { source: 'ceiling', id: 'ac_missing' } } as never,
        ],
        hvacTerminals: [],
      } as never,
    },
  });
  // indoor_living 解析成功：圆 + 标注；正式 indoor_lost 断引用 → 交付物缺设备定位，进 errors
  assert.equal(result.stats[DXF_LAYERS.M_HVAC[0]], 2);
  assert.ok(result.errors.some((e) => e.includes('indoor_lost') && e.includes('正式 HVAC anchor')), JSON.stringify(result.errors));
  assert.ok(!result.warnings.some((w) => w.includes('indoor_lost')), '正式 anchor 断引用不得再走 warning 通道');
});

test('project-dxf: 圆角折线经 centerlineSamples 展开（弧不成直线折点）+ R 标注（codex 二审 blocking）', () => {
  const input = baseInput();
  // 直角三点 + 中点圆角 R0.3：直线走法 = 2 条线；弧感知采样 ≥ 6 段且带 R300 标注。
  // 声明弧心必须是**切线弧**的弧心：90° 角两邻边各退 r 的垂足之交 = 角点 − r·(dirIn+dirOut)，
  // 即 (2−0.3, 5−0.3)=(1.7, 4.7)。只沿一个轴移（如 (2, 4.7)）与邻边不相切，
  // shared/arc.ts 的 tangentArc 按 fail-closed 返回 null（不出半根弧），DXF 走直折线。
  input.house.sceneElements!.push({
    type: 'railing_run', id: 'railing_arc', height: 1,
    points: [
      { x: 0, z: 5 },
      { x: 2, z: 5, radius: 0.3, cx: 1.7, cz: 4.7 },
      { x: 2, z: 3 },
    ],
  });
  const result = buildProjectDxf(input);
  const entities = parseEntities(result.dxf);
  const lines = linesOn(entities, DXF_LAYERS.GLAZING[0]);
  // 原有 glazing（hinged door 不在 GLAZING；此 fixture GLAZING 只有本折线）——弧采样段数 ≥ 6
  const railingLines = lines.filter(([x1, y1, x2, y2]) => Math.abs(y1 - y2) > 1 || x1 < 1900 || x2 > 2100);
  assert.ok(railingLines.length >= 6, `expected sampled arc segments, got ${lines.length}`);
  assert.ok(entities.some((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.GLAZING[0] && e['1'] === 'R300'));
  // 开放折线：起点 (0,-5000) 到终点 (2,-3000)，不存在首尾闭合段
  assert.ok(!lines.some(([x1, y1, x2, y2]) => (x1 === 0 && y1 === -5000 && x2 === 2000 && y2 === -3000)));
});

test('project-dxf: 幕墙按宿主声明厚度画双面线与端封头', () => {
  const result = buildProjectDxf({
    house: {
      rooms: [], furnishings: {}, electrical: [], ceilingZones: [],
      sceneElements: [{
        type: 'curtain_run', id: 'g_test', thickness: 0.24,
        points: [{ x: 0, z: 1 }, { x: 2, z: 1 }], height: 2.8, closed: false,
      }],
    },
  });
  assert.deepEqual(result.errors, []);
  const lines = linesOn(parseEntities(result.dxf), DXF_LAYERS.GLAZING[0]);
  assert.ok(lines.some(([x1, y1, x2, y2]) => x1 === 0 && x2 === 2000 && y1 === -1120 && y2 === -1120), '北侧玻璃面线应按 240mm 带厚偏移');
  assert.ok(lines.some(([x1, y1, x2, y2]) => x1 === 0 && x2 === 2000 && y1 === -880 && y2 === -880), '南侧玻璃面线应按 240mm 带厚偏移');
  assert.ok(lines.some(([x1, y1, x2, y2]) => x1 === 0 && x2 === 0 && Math.abs(y1 + 880) < 1e-6 && Math.abs(y2 + 1120) < 1e-6), '开放端应封头');
  assert.ok(lines.some(([x1, y1, x2, y2]) => x1 === 2000 && x2 === 2000 && Math.abs(y1 + 880) < 1e-6 && Math.abs(y2 + 1120) < 1e-6), '开放端应封头');
});

test('project-dxf: 连续幕墙 parts 只在整体两端封头，不在分段处画横线', () => {
  const result = buildProjectDxf({
    house: {
      rooms: [], furnishings: {}, electrical: [], ceilingZones: [],
      sceneElements: [{
        type: 'curtain_run', id: 'g_parts', thickness: 0.24, height: 2.8,
        points: [{ x: 0, z: 1 }, { x: 4, z: 1 }],
        parts: [
          { id: 'a', points: [{ x: 0, z: 1 }, { x: 2, z: 1 }], wallRefs: ['w_a'], thickness: 0.24 },
          { id: 'b', points: [{ x: 2, z: 1 }, { x: 4, z: 1 }], wallRefs: ['w_b'], thickness: 0.24 },
        ],
      }],
    },
  });
  assert.deepEqual(result.errors, []);
  const lines = linesOn(parseEntities(result.dxf), DXF_LAYERS.GLAZING[0]);
  assert.ok(!lines.some(([x1, y1, x2, y2]) => x1 === 2000 && x2 === 2000), '分段处不应有封头横线');
  assert.ok(lines.some(([x1, y1, x2, y2]) => x1 === 0 && x2 === 0), '整体起点应有封头');
  assert.ok(lines.some(([x1, y1, x2, y2]) => x1 === 4000 && x2 === 4000), '整体终点应有封头');
});

test('project-dxf: 非矩形房间优先 points 轮廓，不用外接矩形（codex 二审 blocking）', () => {
  const input = baseInput();
  input.house.rooms = [{
    ...baseInput().house.rooms![0],
    x: 2, z: 1, width: 4, depth: 2, area: 6.5,
    points: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 1 }, { x: 2, z: 2 }, { x: 0, z: 2 }],
  }];
  const result = buildProjectDxf(input);
  const roomLines = linesOn(parseEntities(result.dxf), DXF_LAYERS.ROOM[0]);
  // 五边形 5 边；外接矩形南边是 (0,-2000)→(4000,-2000) 完整长边——断言不存在该 4000mm 水平边
  assert.equal(roomLines.length, 5);
  assert.ok(!roomLines.some(([x1, y1, x2, y2]) => y1 === -2000 && y2 === -2000 && Math.abs(x2 - x1) === 4000));
});

test('project-dxf: 抽象服务点标注「禁止开槽待SKU」+ 告警（codex 二审 blocking）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    plumbing: [
      { id: 'faucet_abs', room: 'living', type: 'faucet' as never, x: 1, z: 1, height: 0.8, note: 'h=0.8 为抽象服务点，不得按此直接开槽' },
      { id: 'drain_confirmed', room: 'living', type: 'drain' as never, x: 2, z: 1, height: 0.35, construction_status: 'confirmed' },
    ],
  });
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.P_POINTS[0]);
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('faucet_abs') && (e['1'] ?? '').includes('禁止开槽')));
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('drain_confirmed') && !(e['1'] ?? '').includes('禁止开槽')));
  assert.ok(result.warnings.some((w) => w.includes('faucet_abs') && w.includes('禁止直接开槽')));
  assert.ok(!result.warnings.some((w) => w.includes('drain_confirmed')));
});

test('project-dxf: junction 随关联候选路线隔离 M-CAND（codex 二审 major）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    mep: {
      coordination: {
        version: '1', status: 'ok',
        layers: {},
        routes: [
          { id: 'in_a', layer: 'condensate' as never, status: 'confirmed' as never, route_kind: 'candidate', from: { x: 0, z: 0 }, to: { x: 1, z: 0 }, via: [] },
          { id: 'out_phys', layer: 'condensate' as never, status: 'confirmed' as never, from: { x: 2, z: 0 }, to: { x: 3, z: 0 }, via: [] },
        ],
        junctions: [{
          id: 'merge_1', layer: 'condensate' as never, kind: 'merge' as never,
          position: { x: 1.5, z: 0, y: 2.5 }, inlet_routes: ['in_a'], outlet_route: 'out_phys',
          fitting: 'wye' as never, fitting_overlap_m: 0.05, reason: 'test',
        }] as never,
      } as never,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] } as never,
    },
  });
  const entities = parseEntities(result.dxf);
  // junction 圆和「待核验」标注在 M-CAND（设备点层，2026-11-30 子图层拆分后不变）；
  // 路线本体：候选 in_a → M-CAND-C，正式 out_phys → M-ROUTE-C；M-ROUTE（设备点层）无圆
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.M_CAND[0] && e.type === 'CIRCLE' && e['10'] === '1500.0000'));
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.M_CAND[0] && e.type === 'TEXT' && (e['1'] ?? '').includes('merge_1') && (e['1'] ?? '').includes('待核验')));
  assert.ok(!entities.some((e) => e['8'] === DXF_LAYERS.M_ROUTE[0] && e.type === 'CIRCLE'));
  assert.ok(linesOn(entities, 'M-CAND-C').length === 1 && linesOn(entities, 'M-ROUTE-C').length === 1);
  assert.ok(result.warnings.some((w) => w.includes('merge_1')));
});

test('project-dxf: 电气 blocked/pending 点位标注限制 + 告警（codex 三审 blocking）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    house: {
      ...baseInput().house,
      electrical: [
        ...(baseInput().house.electrical ?? []),
        { id: 'sock_blk', room: 'living', type: 'socket', x: 0.5, z: 0.5, height: 1.2, position_status: 'pending', serviceability_status: 'blocked' },
        { id: 'sock_pend', room: 'living', type: 'socket', x: 0.7, z: 0.5, position_status: 'inferred' },
      ] as never,
    },
  });
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.E_POWER[0]);
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('sock_blk') && (e['1'] ?? '').includes('不可用')));
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('sock_pend') && (e['1'] ?? '').includes('待核')));
  assert.ok(result.warnings.some((w) => w.includes('sock_blk') && w.includes('不得按普通点施工')));
  assert.ok(result.warnings.some((w) => w.includes('sock_pend') && w.includes('位置待核')));
});

test('project-dxf: 踢脚线按门洞切分，不横穿门口（codex 三审 blocking）', () => {
  const input = baseInput();
  // 沿墙 [0,4] 踢脚；墙中点 2.0 有 0.9m 门洞 → 踢脚切成 [0,1.55] 与 [2.45,4] 两段
  input.house.sceneElements!.push({ type: 'skirting_region', id: 'sk_main', wall: 'w_north', room: 'living', along: [0, 4], height: 0.1 });
  const result = buildProjectDxf(input);
  const skirtLines = linesOn(parseEntities(result.dxf), DXF_LAYERS.SKIRT[0]);
  assert.deepEqual(skirtLines, [[0, 0, 1550, 0], [2450, 0, 4000, 0]]);
});

test('project-dxf: ascii 模式保留英文限制短语，关键施工限制不丢失（codex 三审 blocking）', () => {
  const input = baseInput();
  input.house.sceneElements!!.push({ type: 'skirting_region', id: 'sk_x', wall: 'w_north', room: 'living', along: [0, 1], height: 0.1 });
  const ascii = buildProjectDxf({
    ...input,
    labels: 'ascii',
    plumbing: [{ id: 'faucet_abs', room: 'living', type: 'faucet' as never, x: 1, z: 1, height: 0.8, note: '抽象服务点，不得按此直接开槽' }],
    mep: {
      coordination: {
        version: '1', status: 'ok', layers: {},
        routes: [{ id: 'r_cand', layer: 'condensate' as never, status: 'pending' as never, route_kind: 'candidate', from: { x: 0, z: 0 }, to: { x: 2, z: 0 }, via: [] }],
        junctions: [],
      } as never,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] } as never,
    },
  });
  const dxf = ascii.dxf;
  assert.ok(dxf.includes('ABSTRACT-NO CUT UNTIL SKU'), '抽象点限制须以英文交付');
  // 2026-11-30：路线文字不再带限制后缀，候选限制由图例一句英文交付
  assert.ok(dxf.includes('CANDIDATE LAYERS (M-CAND-*) ARE NOT FOR CONSTRUCTION'), '候选路线限制须以英文交付（图例）');
  assert.ok(!dxf.includes('禁止开槽'));
});

test('project-dxf: 电气标注带多联数量 xN 与安装墙侧（codex 四审 blocking/major）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    house: {
      ...baseInput().house,
      electrical: [
        { id: 'sock_tv', room: 'living', type: 'socket', x: 1, z: 0, height: 0.3, count: 4, wallSide: 'east' },
        { id: 'sock_one', room: 'living', type: 'socket', x: 2, z: 0 },
      ] as never,
    },
  });
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.E_POWER[0]);
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('sock_tv') && (e['1'] ?? '').includes('x4') && (e['1'] ?? '').includes('east')));
  // 单联无 count 后缀
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('sock_one') && !(e['1'] ?? '').includes(' x')));
});

test('project-dxf: 点位文字带房间现行名（电气 + 给排水），ascii 剥离且缺 rooms 回退 room id', () => {
  // 2026-12-15 PRIV-08：编号与类型之间带所属房间现行名（house.rooms 的 name），只改文字不改圈心坐标。
  const result = buildProjectDxf({
    ...baseInput(),
    house: {
      ...baseInput().house,
      rooms: [{ id: 'living', name: '客厅', x: 2, z: 1, width: 4, depth: 2, height: 2.8, type: 'public' }],
      electrical: [
        { id: 'sock_tv', room: 'living', type: 'socket', x: 1, z: 0, height: 0.3, count: 4, wallSide: 'east' },
        { id: 'sock_one', room: 'living', type: 'socket', x: 4, z: 0 },
      ] as never,
    },
    plumbing: [{ id: 'drain_room', room: 'living', type: 'drain' as never, x: 1, z: 1, height: 0.35 }],
  });
  const entities = parseEntities(result.dxf);
  const eTexts = entities.filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.E_POWER[0]);
  assert.ok(eTexts.some((e) => (e['1'] ?? '').includes('sock_tv 客厅 socket H0.3 x4 east')));
  assert.ok(eTexts.some((e) => (e['1'] ?? '').includes('sock_one 客厅 socket')));
  const pTexts = entities.filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.P_POINTS[0]);
  assert.ok(pTexts.some((e) => (e['1'] ?? '').includes('drain_room 客厅 drain H0.35')));
  // 两点相距足够远、无避让挪动：E-POWER = 2 圈 + 2 文字 = 4；P-POINTS = 圈 + 文字 = 2。
  assert.equal(result.stats[DXF_LAYERS.E_POWER[0]], 4);
  assert.equal(result.stats[DXF_LAYERS.P_POINTS[0]], 2);

  const ascii = buildProjectDxf({
    ...baseInput(),
    labels: 'ascii',
    house: {
      ...baseInput().house,
      electrical: [{ id: 'sock_tv', room: 'living', type: 'socket', x: 1, z: 0 }] as never,
    },
    plumbing: [{ id: 'drain_room', room: 'living', type: 'drain' as never, x: 1, z: 1, height: 0.35 }],
  });
  const asciiEntities = parseEntities(ascii.dxf);
  assert.ok(asciiEntities.some((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.E_POWER[0] && (e['1'] ?? '').includes('sock_tv') && (e['1'] ?? '').includes('socket') && !(e['1'] ?? '').includes('客厅')));
  assert.ok(asciiEntities.some((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.P_POINTS[0] && (e['1'] ?? '').includes('drain_room') && !(e['1'] ?? '').includes('客厅')));

  const noRooms = buildProjectDxf({
    ...baseInput(),
    house: {
      ...baseInput().house,
      rooms: undefined,
      electrical: [{ id: 'sock_tv', room: 'living', type: 'socket', x: 1, z: 0 }] as never,
    },
  });
  const noRoomTexts = parseEntities(noRooms.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.E_POWER[0]);
  assert.ok(noRoomTexts.some((e) => (e['1'] ?? '').includes('sock_tv living socket')));
});

test('project-dxf: 折线墙饰面逐段输出，不连起终点弦（codex 四审 blocking）', () => {
  const input = baseInput();
  // L 形墙：水平段 (0,0)→(2,0) 长 2 + 竖直段 (2,0)→(2,2) 长 2。区间 [1,3] 跨转角：
  // 逐段 = 水平 (1,0)→(2,0) + 竖直 (2,0)→(2,1)；弦线 = (1,0)→(2,1) 斜线（错误）。
  input.house.sceneElements![0] = { type: 'wall', id: 'w_l', x1: 0, z1: 0, x2: 2, z2: 0, thickness: 0.12, line_datum: 'centerline', finish: { tile_bands: [{ id: 'tile_n', room: 'living', along: [1, 3], bottom: 0, height: 2.4 }] } };
  (input.house.sceneElements![0] as Extract<SceneElement, { type: 'wall' }>).segments = [
    { x1: 0, z1: 0, x2: 2, z2: 0 },
    { x1: 2, z1: 0, x2: 2, z2: 2 },
  ];
  const result = buildProjectDxf(input);
  const tileLines = linesOn(parseEntities(result.dxf), DXF_LAYERS.WFIN_TILE[0]);
  assert.equal(tileLines.length, 2);
  assert.ok(tileLines.some(([x1, y1, x2, y2]) => x1 === 1000 && y1 === 0 && x2 === 2000 && y2 === 0), JSON.stringify(tileLines));
  assert.ok(tileLines.some(([x1, y1, x2, y2]) => x1 === 2000 && y1 === 0 && x2 === 2000 && y2 === -1000), JSON.stringify(tileLines));
  // 不存在斜弦 (1000,0)→(2000,-1000)
  assert.ok(!tileLines.some(([x1, y1, x2, y2]) => x1 === 1000 && y1 === 0 && x2 === 2000 && y2 === -1000));
});

test('project-dxf: plumbing 显式 not_for_construction 命中禁施工判定（codex 五审 blocking）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    plumbing: [{ id: 'p_nfc', room: 'living', type: 'drain' as never, x: 1, z: 1, height: 0.35, not_for_construction: true }],
  });
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.P_POINTS[0]);
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('p_nfc') && (e['1'] ?? '').includes('SKU')));
  assert.ok(result.warnings.some((w) => w.includes('p_nfc')));
});

test('project-dxf: 电箱 mount_height 箱底标高随图交付（codex 五审 major）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    house: {
      ...baseInput().house,
      electrical: [
        { id: 'panel_strong', room: 'living', type: 'strong_panel', x: 1, z: 0, mount_height: 1.65 },
      ] as never,
    },
  });
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.E_POWER[0]);
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('panel_strong') && (e['1'] ?? '').includes('H1.65')));
});

test('project-dxf: plumbing 标注带安装墙侧（codex 五审 major）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    plumbing: [{ id: 'toilet_mb', room: 'living', type: 'toilet' as never, x: 1, z: 1, height: 0.35, wallSide: 'west' } as never],
  });
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.P_POINTS[0]);
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('toilet_mb') && (e['1'] ?? '').includes('west')));
});

test('project-dxf: 候选风口终端隔离 M-CAND，正式风口带 id（codex 六审 blocking）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    mep: {
      coordination: { version: '1', status: 'ok', layers: {}, routes: [], junctions: [] } as never,
      sources: {
        electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], outdoor: [],
        hvacTerminals: [
          { id: 'condensate_living_candidate', status: 'pending', system: 'condensate', position: { x: 1, y: 2.5, z: 1 }, kind: 'condensate_drain_candidate', confirmed: false },
          { id: 'supply_living', status: 'confirmed', system: 'refrigerant', position: { x: 2, y: 2.5, z: 2 } },
        ] as never,
      } as never,
    },
  });
  const entities = parseEntities(result.dxf);
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.M_CAND[0] && e.type === 'TEXT' && (e['1'] ?? '').includes('condensate_living_candidate')));
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.M_HVAC[0] && e.type === 'TEXT' && (e['1'] ?? '').includes('supply_living')));
  assert.ok(!entities.some((e) => e['8'] === DXF_LAYERS.M_HVAC[0] && e.type === 'TEXT' && (e['1'] ?? '').includes('candidate')));
  assert.ok(result.warnings.some((w) => w.includes('condensate_living_candidate')));
});

test('project-dxf: floor_region 圆角随声明展开，不出外接矩形（codex 六审 blocking）', () => {
  const input = baseInput();
  // 直角三角形三点 + 第一点 R1.0 圆角：外接矩形闭合折线 = 3 边直角；弧感知 = 采样段 + R1000 标注。
  // 声明弧心取切线弧弧心（两邻边各退 r 的垂足之交 = (0+1, 5+1)=(1, 6)）——与邻边相切，
  // shared/arc.ts 的 tangentArc 才解得出切点；邻边太短（切点 r/tan(θ/2) 超出边长）时
  // fail-closed 不出弧，只走直折线。
  input.house.sceneElements!.push({
    type: 'floor_region', id: 'floor_round',
    points: [
      { x: 0, z: 5, radius: 1.0, cx: 1, cz: 6 },
      { x: 9, z: 5 },
      { x: 0, z: 9 },
    ],
  });
  const result = buildProjectDxf(input);
  const entities = parseEntities(result.dxf);
  // 只取 floor_round 自己的线（z≥5 → DXF y≤−5000；同层还有 floor_living 矩形 z[0,2]，
  // 不过滤会让「≥6 段」被矩形线空转撑过）。
  const floorLines = linesOn(entities, DXF_LAYERS.F_FLOOR[0])
    .filter(([, y1, , y2]) => y1 <= -5000 || y2 <= -5000);
  // 弧采样段数应明显多于 3（直角连接只有 3 条边；若退化成外接矩形则只有 4 条）
  assert.ok(floorLines.length >= 6, `expected arc-sampled segments, got ${floorLines.length}`);
  assert.ok(entities.some((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.F_FLOOR[0] && e['1'] === 'R1000'));
});

test('project-dxf: 普通门洞标注 swing/hinge（codex 六审 major）', () => {
  const result = buildProjectDxf(baseInput());
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.OPENING[0]);
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('op_door') && (e['1'] ?? '').includes('swing=inward') && (e['1'] ?? '').includes('hinge=start')));
});

test('project-dxf: ascii 模式房间标注显式用 id+sqm（codex 六审 minor）', () => {
  const ascii = buildProjectDxf({ ...baseInput(), labels: 'ascii' });
  assert.ok(ascii.dxf.includes('living 8.0sqm'));
  assert.ok(!ascii.dxf.includes('客厅'));
});

test('project-dxf: 降级 notes 写入 D-NOTES 图层随图交付（codex 七审 major）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    notes: ['PLUMBING NOT EXPORTED: render-facts API failed at export time'],
  });
  const entities = parseEntities(result.dxf);
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.D_NOTES[0] && (e['1'] ?? '').includes('PLUMBING NOT EXPORTED')));
});

test('project-dxf: mep 缺失时自动加 MEP NOT EXPORTED 图内说明（codex 七审 major）', () => {
  const result = buildProjectDxf(baseInput());
  const entities = parseEntities(result.dxf);
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.D_NOTES[0] && (e['1'] ?? '').includes('MEP NOT EXPORTED')));
  assert.ok(result.warnings.some((w) => w.startsWith('mep:')));
});

test('project-dxf: 声明圆角的吊顶标「矩形示意-圆角未表达」+ 告警（codex 七审 major）', () => {
  const input = baseInput();
  input.house.ceilingZones = [
    { id: 'ceil_plain', room: 'living', type: 'drop', thickness: 0.08, area: [0, 0, 4, 2] },
    { id: 'ceil_round', room: 'living', type: 'drop', thickness: 0.08, area: [0, 0, 4, 2], corner_radius: 0.1 },
  ];
  const result = buildProjectDxf(input);
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.C_CEIL[0]);
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('ceil_round') && (e['1'] ?? '').includes('矩形示意')));
  assert.ok(!texts.some((e) => (e['1'] ?? '').includes('ceil_plain') && (e['1'] ?? '').includes('矩形示意')));
  assert.ok(result.warnings.some((w) => w.includes('ceil_round') && w.includes('不可直接放线')));
});

test('project-dxf: ascii 模式吊顶近似说明用英文（codex 七审 major）', () => {
  const input = baseInput();
  input.house.ceilingZones = [{ id: 'ceil_round', room: 'living', type: 'drop', thickness: 0.08, area: [0, 0, 4, 2], corner_radii: { nw: 0.1 } }];
  const ascii = buildProjectDxf({ ...input, labels: 'ascii' });
  assert.ok(ascii.dxf.includes('RECT-ENVELOPE ONLY-NO FILLET'));
  assert.ok(!ascii.dxf.includes('矩形示意'));
});

test('project-dxf: 共墙双面饰面标注带房间归属且分侧错开（codex 八审 blocking）', () => {
  const input = baseInput();
  // 同一墙 w_north 两侧声明：living 侧 0~0.30m、kitchen 侧 0~2.65m（同 along）
  input.house.rooms!.push({ id: 'kitchen', name: '厨房', x: 2, z: -2, width: 3, depth: 2, height: 2.8, type: 'service' });
  input.house.sceneElements![0] = { type: 'wall', id: 'w_north', x1: 0, z1: 0, x2: 4, z2: 0, thickness: 0.12, line_datum: 'centerline', finish: { tile_bands: [
    { id: 'tile_balc', room: 'living', along: [0, 1.6], bottom: 0, height: 0.30 },
    { id: 'tile_gbath', room: 'kitchen', along: [0, 1.6], bottom: 0, height: 2.65 },
  ] } };
  const result = buildProjectDxf(input);
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.WFIN_TILE[0]);
  const balc = texts.find((e) => (e['1'] ?? '').includes('tile_balc'));
  const gbath = texts.find((e) => (e['1'] ?? '').includes('tile_gbath'));
  assert.ok(balc && (balc['1'] ?? '').includes('[living]') && (balc['1'] ?? '').includes('0.00~0.30m'));
  assert.ok(gbath && (gbath['1'] ?? '').includes('[kitchen]') && (gbath['1'] ?? '').includes('0.00~2.65m'));
  // 分侧正确性（codex 九审 blocking）：living 在墙南侧（local z+ → DXF y−）、kitchen 北侧
  // （local z− → DXF y+）。z 翻转漏取反时两侧互换：balc 会跑到 y>0、gbath 跑到 y<0。
  assert.ok(balc && Number(balc['20']) < 0, `balc label should sit south (y<0), got ${balc?.['20']}`);
  assert.ok(gbath && Number(gbath['20']) > 0, `gbath label should sit north (y>0), got ${gbath?.['20']}`);
});

test('project-dxf: MEP 竖直管段画圆标记 + 标注起终标高（codex 八审 major）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    mep: {
      coordination: {
        version: '1', status: 'ok', layers: {},
        routes: [{ id: 'drop_bed', layer: 'refrigerant' as never, status: 'confirmed' as never, route_kind: 'physical', from: { x: 1, z: 1, y: 1.30 }, to: { x: 1, z: 1, y: 0.35 }, via: [] }],
        junctions: [],
      } as never,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] } as never,
    },
  });
  const entities = parseEntities(result.dxf);
  // 平面零长 → 不出 LINE，出圆标记；2026-11-30 起冷媒正式路线在子图层 M-ROUTE-R
  assert.ok(!entities.some((e) => e.type === 'LINE' && e['8'] === 'M-ROUTE-R'));
  assert.ok(entities.some((e) => e.type === 'CIRCLE' && e['8'] === 'M-ROUTE-R'));
  const texts = entities.filter((e) => e.type === 'TEXT' && e['8'] === 'M-ROUTE-R');
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('drop_bed') && (e['1'] ?? '').includes('H1.30→0.35')));
});

test('project-dxf: MEP 标高读 from_height/to_height 覆盖值而非端点原始 y（codex 九审 blocking）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    mep: {
      coordination: {
        version: '1', status: 'ok', layers: {},
        routes: [{
          id: 'weak_ap_cov', layer: 'weak_power' as never, status: 'confirmed' as never, route_kind: 'physical', // 夹具原写 weak_current（不在专业表，2026-11-30 起报错）
          from: { x: 1, z: 1, y: 0.50 }, to: { x: 3, z: 1, y: 0.90 }, via: [],
          from_height: 1.30, to_height: 0.35, // 路线声明覆盖端点原始 y
        }],
        junctions: [],
      } as never,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] } as never,
    },
  });
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === 'M-ROUTE-W');
  // 读覆盖值 H1.30→0.35；读原始端点 y 会错标 H0.50→0.90
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('H1.30→0.35')), JSON.stringify(texts.map((e) => e['1'])));
  assert.ok(!texts.some((e) => (e['1'] ?? '').includes('H0.50→0.90')));
});

test('project-dxf: 候选 anchor（pending/候选汇流节点）隔离 M-CAND，不与 junction 双画（codex 十审 blocking）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    mep: {
      coordination: {
        version: '1', status: 'ok', layers: {},
        routes: [{
          id: 'in_a', layer: 'condensate' as never, status: 'confirmed' as never, route_kind: 'candidate',
          from: 'condensate_outlet_cand', to: 'merge_node', via: [],
        }],
        junctions: [{
          id: 'merge_node', layer: 'condensate' as never, kind: 'merge' as never,
          position: { x: 1.5, z: 0, y: 2.5 }, inlet_routes: ['in_a'], outlet_route: 'out_x',
          fitting: 'wye' as never, fitting_overlap_m: 0.05, reason: 'test',
        }] as never,
      } as never,
      sources: {
        electrical: [], plumbing: [], ceiling: [], hvacTerminals: [], outdoor: [],
        hvacAnchors: [
          { id: 'merge_node', status: 'pending' as never, system: 'condensate' as never, position: { x: 1.5, y: 2.5, z: 0 } },
          { id: 'indoor_ok', status: 'confirmed' as never, system: 'refrigerant' as never, position: { x: 3, y: 2.8, z: 1 } },
        ] as never,
      } as never,
    },
  });
  const entities = parseEntities(result.dxf);
  // merge_node 只进 M-CAND（junction 一份 + anchor 隔离后同图层），不出现在 M-HVAC
  assert.ok(!entities.some((e) => e['8'] === DXF_LAYERS.M_HVAC[0] && (e['1'] ?? '').includes('merge_node')));
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.M_CAND[0] && e.type === 'CIRCLE' && e['10'] === '1500.0000'));
  // 正常 anchor 留 M-HVAC
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.M_HVAC[0] && e.type === 'TEXT' && (e['1'] ?? '').includes('indoor_ok')));
  assert.ok(result.warnings.some((w) => w.includes('merge_node') && w.includes('M-CAND')));
});

test('project-dxf: 等高路线也标注安装标高（codex 十审 major）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    mep: {
      coordination: {
        version: '1', status: 'ok', layers: {},
        routes: [{ id: 'strong_main', layer: 'refrigerant' as never, status: 'confirmed' as never, route_kind: 'physical', from: { x: 0, z: 0, y: 2.55 }, to: { x: 3, z: 0, y: 2.55 }, via: [] }],
        junctions: [],
      } as never,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] } as never,
    },
  });
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === 'M-ROUTE-R');
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('strong_main') && (e['1'] ?? '').includes('H2.55')));
});

test('project-dxf: ascii 模式标高分隔符用 ->（codex 十审 minor）', () => {
  const ascii = buildProjectDxf({
    ...baseInput(),
    labels: 'ascii',
    mep: {
      coordination: {
        version: '1', status: 'ok', layers: {},
        routes: [{ id: 'drop', layer: 'refrigerant' as never, status: 'confirmed' as never, route_kind: 'physical', from: { x: 1, z: 1, y: 1.30 }, to: { x: 1, z: 1, y: 0.35 }, via: [] }],
        junctions: [],
      } as never,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] } as never,
    },
  });
  assert.ok(ascii.dxf.includes('H1.30->0.35'));
  assert.ok(!ascii.dxf.includes('→'));
});

test('project-dxf: 协调示意家具不进 A-FURN，告警显形（codex 十一审 blocking）', () => {
  const input = baseInput();
  input.house.furnishings = {
    master_bedroom: [
      { type: 'mb_vanity_pvc_wardrobe_entry', x: 4.10, z: 4.62 }, // 端点锚，居中会漂移
      { type: 'bed_150', x: 1, z: 1, support: { kind: 'floor' } },
    ],
  };
  const result = buildProjectDxf(input);
  const entities = parseEntities(result.dxf);
  // 示意件外框不存在；普通家具正常
  const furnTexts = entities.filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.FURN[0]);
  assert.ok(!furnTexts.some((e) => (e['1'] ?? '').includes('mb_vanity_pvc_wardrobe_entry')));
  assert.ok(furnTexts.some((e) => (e['1'] ?? '').includes('bed_150')));
  assert.ok(result.warnings.some((w) => w.includes('mb_vanity_pvc_wardrobe_entry') && w.includes('M-CAND')));
});

test('project-dxf: 柜面安装灯具标注宿主柜体与安装面（codex 十一审 major）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    house: {
      ...baseInput().house,
      electrical: [
        { id: 'night_mid', room: 'living', type: 'night_light', x: 1, z: 1, height: 0.3, mountAnchor: { kind: 'furniture_face', furnitureId: 'mb_cabinet', face: 'east' } },
      ] as never,
    },
  });
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.E_LIGHT[0]);
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('night_mid') && (e['1'] ?? '').includes('M=mb_cabinet/east')));
});

test('project-dxf: 图内声明阶段范围（codex 十一审 major）', () => {
  const result = buildProjectDxf({ ...baseInput(), notes: ['PHASE: full (all furnishings)'] });
  assert.ok(parseEntities(result.dxf).some((e) => e['8'] === DXF_LAYERS.D_NOTES[0] && (e['1'] ?? '').includes('PHASE: full')));
});

test('project-dxf: electrical 缺省时 E-* 为空 + D-NOTE + 告警，不缓存兜底（codex 十三审 blocking）', () => {
  const input = baseInput();
  delete (input.house as { electrical?: unknown }).electrical;
  const result = buildProjectDxf(input);
  const entities = parseEntities(result.dxf);
  assert.ok(!entities.some((e) => (e['8'] ?? '').startsWith('E-')));
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.D_NOTES[0] && (e['1'] ?? '').includes('ELECTRICAL NOT EXPORTED')));
  assert.ok(result.warnings.some((w) => w.startsWith('electrical:')));
});

test('project-dxf: furnishings 缺省时 A-FURN 为空 + D-NOTE + 告警（codex 十四审 blocking）', () => {
  const input = baseInput();
  input.house.furnishings = { master_bedroom: [{ type: 'bed_150', x: 1, z: 1, support: { kind: 'floor' } }] };
  const withData = buildProjectDxf(input);
  assert.ok(withData.stats[DXF_LAYERS.FURN[0]] > 0);
  const input2 = baseInput();
  delete (input2.house as { furnishings?: unknown }).furnishings;
  const result = buildProjectDxf(input2);
  const entities = parseEntities(result.dxf);
  assert.equal(result.stats[DXF_LAYERS.FURN[0]], undefined);
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.D_NOTES[0] && (e['1'] ?? '').includes('FURNISHINGS NOT EXPORTED')));
  assert.ok(result.warnings.some((w) => w.startsWith('furnishings:')));
});

test('project-dxf: length 型家具外框用显式 length，不吃目录宽（codex 十六审 major）', () => {
  const input = baseInput();
  // bath_side_cabinet 目录宽 0.45；显式 length 0.90 / depth 0.50 → 外框应为 900×500mm
  input.house.furnishings = { master_bedroom: [{ type: 'bath_side_cabinet', x: 1, z: 1, length: 0.90, depth: 0.50, support: { kind: 'floor' } }] };
  const result = buildProjectDxf(input);
  const furnLines = linesOn(parseEntities(result.dxf), DXF_LAYERS.FURN[0]);
  // 旋转 0：矩形四边中应存在跨越 900mm 的水平边与 500mm 的竖直边
  const horizontal = furnLines.filter(([x1, y1, x2, y2]) => y1 === y2 && Math.abs(x2 - x1) > 100);
  const vertical = furnLines.filter(([x1, y1, x2, y2]) => x1 === x2 && Math.abs(y2 - y1) > 100);
  assert.ok(horizontal.some(([x1, , x2]) => Math.abs(x2 - x1) === 900), JSON.stringify(furnLines));
  assert.ok(vertical.some(([, y1, , y2]) => Math.abs(y2 - y1) === 500), JSON.stringify(furnLines));
  assert.ok(!horizontal.some(([x1, , x2]) => Math.abs(x2 - x1) === 450));
});

test('project-dxf: 跳过实体逐条写 D-NOTES（codex 十七审 major）', () => {
  // issue #195 第 3 条后：正式 anchor 断引用已 fail-closed 进 errors（见上一条用例），
  // 「跳过原因随图交付」由仍走 warning 的**候选** anchor（pending，M-CAND 非放线依据）覆盖。
  const result = buildProjectDxf({
    ...baseInput(),
    mep: {
      coordination: { version: '1', status: 'ok', layers: {}, routes: [], junctions: [] } as never,
      sources: {
        electrical: [], plumbing: [], outdoor: [],
        ceiling: [{ id: 'ac_lost', room: 'living', type: 'ac_indoor' as never, x: 10.3, z: 4.75 } as never],
        hvacAnchors: [
          { id: 'indoor_lost', status: 'pending' as never, system: 'refrigerant' as never, ref: { source: 'ceiling', id: 'ac_missing' } } as never,
        ],
        hvacTerminals: [],
      } as never,
    },
  });
  // 候选 anchor 引用解不出来 → 跳过 + 原因 + id 进 D-NOTES 随图交付（不判交付失败）
  assert.deepEqual(result.errors, []);
  assert.ok(parseEntities(result.dxf).some((e) => e['8'] === DXF_LAYERS.D_NOTES[0] && (e['1'] ?? '').includes('indoor_lost')));
  assert.ok(result.warnings.some((w) => w.includes('indoor_lost') && w.includes('未导出')));
});

test('project-dxf: MEP 路线端点悬空 fail-closed——诊断进 errors，不再 warning 跳过后照常出图（issue #98）', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    mep: {
      coordination: {
        version: '1', status: 'ok', layers: {},
        routes: [{ id: 'r_lost', layer: 'condensate' as never, status: 'confirmed' as never, from: 'ghost_a', to: 'ghost_b', via: [] }],
        junctions: [],
      } as never,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] } as never,
    },
  });
  // 端点未解析 → 整次导出不成立：诊断进 errors（与点位定位 fail-closed 同一通道），
  // 不降级成 warning/D-NOTES 后照样交付缺路线的施工图。
  assert.ok(result.errors.some((e) => e.includes('r_lost') && e.includes('端点未解析')), JSON.stringify(result.errors));
  assert.ok(!result.warnings.some((w) => w.includes('r_lost')), '悬空路线不得再走 warning 通道');
  assert.ok(!parseEntities(result.dxf).some((e) => e['8'] === DXF_LAYERS.D_NOTES[0] && (e['1'] ?? '').includes('r_lost')));
});

test('project-dxf: ascii 模式路线标注显式带 id，同 label 路线可区分（codex 十三审 minor）', () => {
  const ascii = buildProjectDxf({
    ...baseInput(),
    labels: 'ascii',
    mep: {
      coordination: {
        version: '1', status: 'ok', layers: {},
        routes: [
          { id: 'route_a', layer: 'condensate' as never, status: 'confirmed' as never, label: '客厅冷凝', from: { x: 0, z: 0 }, to: { x: 1, z: 0 }, via: [] },
          { id: 'route_b', layer: 'condensate' as never, status: 'confirmed' as never, label: '客厅冷凝', from: { x: 2, z: 2 }, to: { x: 3, z: 2 }, via: [] },
        ],
        junctions: [],
      } as never,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] } as never,
    },
  });
  assert.ok(ascii.dxf.includes('route_a'));
  assert.ok(ascii.dxf.includes('route_b'));
});

test('project-dxf: 换行标注规范化为单行，DXF 组码结构不损坏（codex 二十审 blocking）', () => {
  const result = buildProjectDxf({
    house: { rooms: [{ id: 'r', name: '第一行\n第二行', x: 1, z: 1, width: 2, depth: 2, height: 2.8, type: 'public' }], furnishings: {}, electrical: [], ceilingZones: [], sceneElements: [] },
  });
  // 实体总数应为 2（房间框折线 4 边 + 名称 1 条 TEXT——换行不得拆出多余实体或错位组码）
  assert.ok(result.dxf.split('\n').filter((line) => line === 'TEXT').length >= 1);
  // 原始双行串不得出现（规范化为单行 '第一行 第二行'）
  assert.ok(!result.dxf.includes('第一行\n第二行'));
  assert.ok(result.dxf.includes('第一行 第二行'));
  // 仅剩 plumbing/mep 缺省两条预期告警，无换行相关告警
  assert.deepEqual(result.warnings.filter((w) => !w.startsWith('plumbing:') && !w.startsWith('mep:')), []);
});

test('project-dxf: 墙锚家具按细分段参照（与 3D 同口径，codex 二十审 major）', () => {
  const input = baseInput();
  // 墙带细分段 [0→1] 与 [1→4]（共线）；床 along 2.0——主线口径合法（全长 4 的合法域
  // [0.75,3.25] 含 2.0，会画在 (2,0)），细分段口径首段长 1、合法域 [0.75,0.25] 为空 → 跳过。
  // DXF 必须与 3D 一致跳过（issue #98 PR-3 起 along 合法域含家具半宽内缩，三处同一解算）。
  (input.house.sceneElements![0] as Extract<SceneElement, { type: 'wall' }>).segments = [
    { x1: 0, z1: 0, x2: 1, z2: 0 },
    { x1: 1, z1: 0, x2: 4, z2: 0 },
  ];
  input.house.furnishings = { master_bedroom: [{ type: 'bed_150', wall: 'w_north', wall_side: 'south', along: 2.0, support: { kind: 'floor' } }] };
  const result = buildProjectDxf(input);
  assert.equal(result.stats[DXF_LAYERS.FURN[0]], undefined);
  // 越界锚定必须显形为摆位诊断（导出失败），不是静默跳过。
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /places furniture outside wall span/);
  // 对照：细分段 [0→2] 与 [2→4]，along 1.0 落在首段合法域 [0.75,1.25] 内 → 正常画出。
  (input.house.sceneElements![0] as Extract<SceneElement, { type: 'wall' }>).segments = [
    { x1: 0, z1: 0, x2: 2, z2: 0 },
    { x1: 2, z1: 0, x2: 4, z2: 0 },
  ];
  input.house.furnishings = { master_bedroom: [{ type: 'bed_150', wall: 'w_north', wall_side: 'south', along: 1.0, support: { kind: 'floor' } }] };
  const result2 = buildProjectDxf(input);
  assert.ok((result2.stats[DXF_LAYERS.FURN[0]] ?? 0) > 0);
  assert.deepEqual(result2.errors, []);
});

test('project-dxf: ascii 标注模式剥离中文，几何不变', () => {
  const utf8 = buildProjectDxf(baseInput());
  const ascii = buildProjectDxf({ ...baseInput(), labels: 'ascii' });
  assert.ok(utf8.dxf.includes('客厅'));
  assert.ok(!ascii.dxf.includes('客厅'));
  assert.equal(ascii.stats[DXF_LAYERS.ROOM[0]], utf8.stats[DXF_LAYERS.ROOM[0]]);
});

test('project-dxf: 吊顶 area 四元组画矩形；无 area 的分区 warning 显形', () => {
  const result = buildProjectDxf({
    ...baseInput(),
    house: { ...baseInput().house, ceilingZones: [
      baseInput().house.ceilingZones![0],
      { id: 'ac_living', room: 'living', type: 'ac_indoor' as never },
    ] },
  });
  const ceilLines = linesOn(parseEntities(result.dxf), DXF_LAYERS.C_CEIL[0]);
  assert.equal(ceilLines.length, 4); // 矩形四边
  assert.ok(result.warnings.some((w) => w.includes('ac_living')));
});

// --- 点位定位 fail-closed（issue #98 / Codex 266331dd blocking）---

/** 1m 墙（带 line_datum），供沿墙点位解算用例共用。 */
function oneMetreWall(): SceneElement {
  // thickness 随声明携带（2026-11-29 阶段 1）：点位圈心 = faceDistance + 墙缝 + 半件厚，
  // 无声明的宿主墙 fail-closed 拒解；0.12 + centerline 下圈心仍 −75mm，断言数值不变。
  return { type: 'wall', id: 'w_1m', x1: 0, z1: 0, x2: 1, z2: 0, line_datum: 'centerline', thickness: 0.12 };
}

test('project-dxf: 电气点位定位解算失败 = 整次导出失败（1m 墙 + along=2 最小复现）', () => {
  const result = buildProjectDxf({
    house: {
      rooms: [],
      furnishings: {},
      electrical: [{ id: 'sock_over', room: 'living', type: 'socket', wall: 'w_1m', wallSide: 'south', along: 2 }],
      ceilingZones: [],
      sceneElements: [oneMetreWall()],
    },
  });
  // 解不出的点位不出圈（与旧行为相同），但诊断必须进 errors 而不是 warnings：
  // 两个入口（web 按钮 / npm run export:dxf）只认 errors，进 warnings 会照样交付缺点位图纸。
  assert.equal(result.stats[DXF_LAYERS.E_POWER[0]], undefined);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /sock_over/);
  assert.match(result.errors[0], /along=2\.000/);
  assert.match(result.errors[0], /越出墙段/);
  assert.ok(!result.warnings.some((w) => w.includes('未解析定位')), '定位失败不得降级为 warning');
});

test('project-dxf: 电气点位宿主墙断引用同样令导出失败', () => {
  const result = buildProjectDxf({
    house: {
      rooms: [],
      furnishings: {},
      electrical: [{ id: 'sock_lost_wall', room: 'living', type: 'socket', wall: 'w_missing', wallSide: 'south', along: 0.5 }],
      ceilingZones: [],
      sceneElements: [oneMetreWall()],
    },
  });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /sock_lost_wall/);
  assert.match(result.errors[0], /w_missing/);
  assert.equal(result.stats[DXF_LAYERS.E_POWER[0]], undefined);
});

test('project-dxf: 给排水点位定位解算失败同样令导出失败（P-POINTS 不出圈）', () => {
  const result = buildProjectDxf({
    house: {
      rooms: [],
      furnishings: {},
      electrical: [],
      ceilingZones: [],
      sceneElements: [oneMetreWall()],
    },
    plumbing: [{ id: 'drain_over', room: 'living', type: 'drain', wall: 'w_1m', wallSide: 'south', along: 9 }],
  });
  assert.equal(result.stats[DXF_LAYERS.P_POINTS[0]], undefined);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /drain_over/);
  assert.match(result.errors[0], /along=9\.000/);
});

test('project-dxf: 合法沿墙点位照常出圈且不产生 errors（fail-closed 不误伤）', () => {
  const result = buildProjectDxf({
    house: {
      rooms: [],
      furnishings: {},
      electrical: [{ id: 'sock_ok', room: 'living', type: 'socket', wall: 'w_1m', wallSide: 'south', along: 0.5 }],
      ceilingZones: [],
      sceneElements: [oneMetreWall()],
    },
  });
  assert.deepEqual(result.errors, []);
  assert.equal(result.stats[DXF_LAYERS.E_POWER[0]], 2); // 圆 + 文字
  // 坐标口径不变：墙线 datum (0.5,0) + 薄板惯例 0.075m 朝南 → DXF (500, -75)。
  const circles = parseEntities(result.dxf).filter((e) => e.type === 'CIRCLE' && e['8'] === DXF_LAYERS.E_POWER[0]);
  assert.equal(circles.length, 1);
  assert.equal(circles[0]['10'], '500.0000');
  assert.equal(circles[0]['20'], '-75.0000');
});

test('project-dxf: 玻璃线旁落地家具——墙只在 anchorWalls 时照常出图（#98 Tier 1）', () => {
  // suppressed 墙（玻璃幕）不在 sceneElements 里（实体盒不渲染、由 curtain 替代），
  // 但落地家具以其墙线为墙锚基准：3D/verify 以全量墙解算，DXF 须同源。
  // anchorWalls 缺省时回落 sceneElements 墙——下条测试钉住该回落仍 fail-closed。
  // thickness 随声明携带（2026-11-29 阶段 1：现网 suppressed 玻璃线墙也声明 0.12，
  // 沿玻璃线定位的家具按墙解算完成面距离）。
  const glassWall = { id: 'w_glass', x1: 0, z1: 0, x2: 4, z2: 0, line_datum: 'centerline', thickness: 0.12 } as const;
  const input: ProjectDxfInput = {
    house: {
      rooms: [],
      furnishings: {
        test: [{ type: 'shelf', id: 't.shelf', wall: 'w_glass', wall_side: 'south', along: 1.0, wall_clearance: 0, support: { kind: 'floor' } }],
      },
      electrical: [],
      ceilingZones: [],
      sceneElements: [],
      anchorWalls: [glassWall],
    },
  };
  const result = buildProjectDxf(input);
  assert.deepEqual(result.errors, []);
  assert.ok((result.stats[DXF_LAYERS.FURN[0]] ?? 0) > 0, '墙锚置物架应在 A-FURN 出外框');
  // 中心 (1.0, 0.26) → DXF (1000, -260)：外框 4 角 x ∈ {600, 1400}、y ∈ {-60, -460}。
  const furnLines = linesOn(parseEntities(result.dxf), DXF_LAYERS.FURN[0]);
  assert.ok(furnLines.length > 0, 'A-FURN 应有外框线段');
  assert.ok(furnLines.some(([x1, y1]) => x1 === 600 && y1 === -60), '外框角点应含 (600,-60)');
});

test('project-dxf: anchorWalls 缺省时玻璃线墙锚仍 fail-closed（回落旧行为）', () => {
  const result = buildProjectDxf({
    house: {
      rooms: [],
      furnishings: {
        test: [{ type: 'shelf', id: 't.shelf', wall: 'w_glass', wall_side: 'south', along: 1.0, wall_clearance: 0, support: { kind: 'floor' } }],
      },
      electrical: [],
      ceilingZones: [],
      sceneElements: [],
    },
  });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /wall "w_glass" not found/);
});

// --- 墙体结构分层（2026-11-28 平面示意图：承重与非承重必须区分出图）---

test('project-dxf: 墙按 structure/demolish 分层（shear→A-WALL-SHEAR / 待拆→A-WALL-DEMO / 其余→A-WALL）', () => {
  const result = buildProjectDxf({
    house: {
      rooms: [],
      furnishings: {},
      electrical: [],
      ceilingZones: [],
      sceneElements: [
        { type: 'wall', id: 'w_shear', x1: 0, z1: 0, x2: 4, z2: 0, thickness: 0.12, line_datum: 'centerline', structure: 'shear', structure_status: 'inferred' },
        { type: 'wall', id: 'w_fill', x1: 0, z1: 2, x2: 4, z2: 2, thickness: 0.12, line_datum: 'centerline' },
        { type: 'wall', id: 'w_demo', x1: 0, z1: 4, x2: 2, z2: 4, thickness: 0.12, line_datum: 'centerline', demolish: true },
        { type: 'wall', id: 'w_demo_shear', x1: 0, z1: 6, x2: 2, z2: 6, thickness: 0.12, line_datum: 'centerline', structure: 'shear', structure_status: 'inferred', demolish: true },
      ] as SceneElement[],
    },
  });
  const entities = parseEntities(result.dxf);
  // 剪力墙进 A-WALL-SHEAR；无 structure 的墙留 A-WALL。2026-11-30 起双面线（±60）+ 两端封头
  assert.deepEqual(sortedLines(entities, DXF_LAYERS.WALL_SHEAR[0]), [[0, -60, 0, 60], [0, -60, 4000, -60], [0, 60, 4000, 60], [4000, -60, 4000, 60]]);
  assert.deepEqual(sortedLines(entities, DXF_LAYERS.WALL[0]), [[0, -2060, 4000, -2060], [0, -1940, 0, -2060], [0, -1940, 4000, -1940], [4000, -1940, 4000, -2060]]);
  // 拆除墙（拆除优先于结构分层）：两条都在 A-WALL-DEMO（虚线层），各带「id 拆」标注
  // 每道待拆墙 = 面线 2（y = 中心 ± 60）+ 两端封头 2；w_demo 中心 -4000、w_demo_shear 中心 -6000
  const demoExpected = [-4000, -6000].flatMap((cy) => [
    [0, cy - 60, 2000, cy - 60], [0, cy + 60, 0, cy - 60], [0, cy + 60, 2000, cy + 60], [2000, cy + 60, 2000, cy - 60],
  ]);
  assert.deepEqual(sortedLines(entities, DXF_LAYERS.WALL_DEMO[0]), demoExpected.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3] - y[3]));
  const demoTexts = entities.filter((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.WALL_DEMO[0]);
  assert.ok(demoTexts.some((e) => (e['1'] ?? '').includes('w_demo') && (e['1'] ?? '').includes('拆')));
  assert.ok(demoTexts.some((e) => (e['1'] ?? '').includes('w_demo_shear') && (e['1'] ?? '').includes('拆')));
  // 剪力墙实体填充带（4000mm / 500 = 8 格 × 2 三角）与图层粗线宽
  assert.equal(entities.filter((e) => e.type === 'SOLID' && e['8'] === DXF_LAYERS.WALL_SHEAR[0]).length, 16);
  // 图例进 D-NOTES 随图交付：剪力墙数（均为 inferred）+ 拆除墙 id
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.D_NOTES[0] && (e['1'] ?? '').includes('A-WALL-SHEAR=1') && (e['1'] ?? '').includes('all inferred')));
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.D_NOTES[0] && (e['1'] ?? '').includes('w_demo') && (e['1'] ?? '').includes('w_demo_shear')));
});

test('project-dxf: 剪力墙被门洞切开仍在 A-WALL-SHEAR，洞口封头在 A-OPENING', () => {
  const result = buildProjectDxf({
    house: {
      rooms: [],
      furnishings: {},
      electrical: [],
      ceilingZones: [],
      sceneElements: [
        { type: 'wall', id: 'w_shear_door', x1: 0, z1: 0, x2: 4, z2: 0, structure: 'shear', structure_status: 'confirmed',
          thickness: 0.12, line_datum: 'centerline',
          openings: [{ id: 'op_door', type: 'door', x: 2, z: 0, width: 0.9, height: 2.1 }] },
      ] as SceneElement[],
    },
  });
  const entities = parseEntities(result.dxf);
  // 2026-11-30 起双面线（±60），每侧被门洞切成两段；墙两端封头同样画（复核修复）
  assert.deepEqual(sortedLines(entities, DXF_LAYERS.WALL_SHEAR[0]), [[0, -60, 0, 60], [0, -60, 1550, -60], [0, 60, 1550, 60], [2450, -60, 4000, -60], [2450, 60, 4000, 60], [4000, -60, 4000, 60]]);
  assert.equal(linesOn(entities, DXF_LAYERS.OPENING[0]).length, 4);
  // confirmed 剪力墙：图例不写 all inferred
  assert.ok(entities.some((e) => e['8'] === DXF_LAYERS.D_NOTES[0] && (e['1'] ?? '').includes('A-WALL-SHEAR=1') && (e['1'] ?? '').includes('1 confirmed')));
});

test('project-dxf: 多联动推拉门画当前态扇页、框带与东叠栈体', () => {
  const input = baseInput();
  input.house.sceneElements = [
    { type: 'wall', id: 'w_west', x1: 0, z1: 0, x2: 0, z2: 3.12, thickness: 0.12, line_datum: 'centerline' },
    { type: 'wall', id: 'w_east', x1: 4.12, z1: 0, x2: 4.12, z2: 3.12, thickness: 0.12, line_datum: 'centerline' },
    {
      type: 'multi_panel_sliding_door_run', id: 'multi_panel_sliding_door_gbath', room: 'room_test',
      line_anchor: { wall: 'w_east', wall_side: 'west', along: 1.0 },
      start_wall: { wall: 'w_west', wall_side: 'east' },
      end_wall: { wall: 'w_east', wall_side: 'west' },
      panels: 3, height: 2.1, leaf_bottom_gap: 0.005, open: true, stack_side: 'east', frame_side: 'south', frame_depth: 0.08, leaf_thickness: 0.008,
    },
  ];
  const result = buildProjectDxf(input);
  const entities = parseEntities(result.dxf);
  assert.deepEqual(result.errors, []);
  assert.equal(linesOn(entities, DXF_LAYERS.DOOR[0]).length, 11);
  assert.ok(entities.some((entity) => entity.type === 'TEXT' && entity['8'] === DXF_LAYERS.DOOR[0] && (entity['1'] ?? '').includes('三联动 开 东叠')));
});

test('project-dxf: 单扇口袋门画门扇+U形套板，不画铰链弧', () => {
  const input = baseInput();
  input.house.sceneElements = [{
    type: 'single_pocket_door_run', id: 'd_pocket', opening_id: 'd_pocket',
    points: [{ x: 1, z: 2 }, { x: 2, z: 2 }],
    height: 2.2, open: true, pocket_side: 'start', mount_side: 'south',
    leaf_thickness: 0.04, casing_depth: 0.10,
  }];
  const result = buildProjectDxf(input);
  const entities = parseEntities(result.dxf);
  assert.equal(linesOn(entities, DXF_LAYERS.DOOR[0]).length, 4);
  assert.equal(entities.some((e) => e.type === 'ARC' && e['8'] === DXF_LAYERS.DOOR[0]), false);
  assert.ok(entities.some((e) => e.type === 'TEXT' && e['8'] === DXF_LAYERS.DOOR[0] && (e['1'] ?? '').includes('单扇口袋门')));
});
