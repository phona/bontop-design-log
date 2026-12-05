import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProjectDxf, DXF_LAYERS, POINT_LABEL_OPTIONS, ROUTE_DISCIPLINES, ROUTE_TEXT_MAX_CHARS, routeLayerName, type ProjectDxfInput } from '../../shared/dxf/project-dxf.js';
import { ProjectCatalog } from '../../server/project-catalog.js';
import { mergeSceneElements, parseOverlayFiles } from '../../server/overlay-merge.js';
import { loadMepCoordinationConfig } from '../../server/config-loader.js';
import { ProjectRenderFactsLoader } from '../../server/project-render-facts-loader.js';
import { endpointSourcesFromFacts } from '../../shared/mep-hvac-coordination-schema.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import type { SceneElement } from '../../shared/types.js';

/**
 * DXF 可读性修复（2026-11-30，DXF 导出审计）：专业子图层 / 零长度线 / 墙双面线 / 路线文字 /
 * 图例 / 编码声明。夹具最小化：一道墙 + 一个房间，MEP 按用例给。
 * 夹具绕过 zod（as never），schema 的 construction_status 默认值 'pending' 不会生效——
 * 意图是「候选」的路线必须显式写 construction_status: 'pending'（与生产配置逐条声明一致）。
 */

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

function tableRecords(dxf: string, table: 'LTYPE' | 'LAYER'): Array<Record<string, string>> {
  const lines = dxf.split('\n').map((line) => line.trim());
  const pairs: Array<[number, string]> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([Number(lines[i]), lines[i + 1]]);
  const records: Array<Record<string, string>> = [];
  let inTable = false;
  let current: Record<string, string> | undefined;
  for (let i = 0; i < pairs.length; i += 1) {
    const [code, value] = pairs[i];
    if (code === 0 && value === 'TABLE') { inTable = pairs[i + 2]?.[1] === table; continue; }
    if (code === 0 && value === 'ENDTAB') { inTable = false; continue; }
    if (!inTable) continue;
    if (code === 0 && value === table) {
      if (current) records.push(current);
      current = {};
      continue;
    }
    if (!current) continue;
    current[String(code)] = value;
  }
  if (current) records.push(current);
  return records;
}

function linesOn(entities: Array<Record<string, string>>, layer: string): Array<Array<number>> {
  return entities
    .filter((e) => e.type === 'LINE' && e['8'] === layer)
    .map((e) => [Number(e['10']), Number(e['20']), Number(e['11']), Number(e['21'])]);
}

/** 实体集合的包围盒 [minX, minY, maxX, maxY]（TEXT 按保守宽估：全角 = 字高，ASCII = 0.6 字高）。 */
function entityBox(entities: Array<Record<string, string>>): [number, number, number, number] | undefined {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const e of entities) {
    const xs: number[] = [];
    const ys: number[] = [];
    if (e.type === 'LINE') {
      xs.push(Number(e['10']), Number(e['11'])); ys.push(Number(e['20']), Number(e['21']));
    } else if (e.type === 'CIRCLE') {
      const r = Number(e['40']);
      xs.push(Number(e['10']) - r, Number(e['10']) + r); ys.push(Number(e['20']) - r, Number(e['20']) + r);
    } else if (e.type === 'SOLID') {
      xs.push(Number(e['10']), Number(e['11']), Number(e['12']), Number(e['13']));
      ys.push(Number(e['20']), Number(e['21']), Number(e['22']), Number(e['23']));
    } else if (e.type === 'TEXT') {
      const h = Number(e['40']);
      let units = 0;
      for (const ch of e['1'] ?? '') units += ch.charCodeAt(0) > 0x7f ? 1 : 0.6;
      xs.push(Number(e['10']), Number(e['10']) + Math.max(units, 1) * h);
      ys.push(Number(e['20']), Number(e['20']) + h);
    } else continue;
    minX = Math.min(minX, ...xs); maxX = Math.max(maxX, ...xs);
    minY = Math.min(minY, ...ys); maxY = Math.max(maxY, ...ys);
  }
  return minX === Infinity ? undefined : [minX, minY, maxX, maxY];
}

function textsOn(entities: Array<Record<string, string>>, layer: string): Array<{ text: string; x: number; y: number; h: number }> {
  return entities
    .filter((e) => e.type === 'TEXT' && e['8'] === layer)
    .map((e) => ({ text: e['1'] ?? '', x: Number(e['10']), y: Number(e['20']), h: Number(e['40']) }));
}

const house = (sceneElements: SceneElement[] = []): ProjectDxfInput['house'] => ({
  rooms: [], furnishings: {}, electrical: [], ceilingZones: [], sceneElements,
});

const sources = { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [] } as never;

function mepWith(routes: unknown[], extra: Record<string, unknown> = {}): NonNullable<ProjectDxfInput['mep']> {
  return {
    coordination: { version: '1', status: 'ok', layers: {}, routes, junctions: [], ...extra } as never,
    sources,
  };
}

// --- 1. 专业 → 子图层 ---

test('project-dxf: 十个专业各进自己的 M-CAND-<后缀> 子图层，不进 M-CAND / M-ROUTE（pending 全候选）', () => {
  const routes = Object.keys(ROUTE_DISCIPLINES).map((layer, i) => ({
    id: `r_${layer}`, layer, status: 'pending', construction_status: 'pending', from: { x: i, z: 0 }, to: { x: i + 0.5, z: 0 }, via: [],
  }));
  const result = buildProjectDxf({ house: house(), mep: mepWith(routes) });
  assert.deepEqual(result.errors, []);
  for (const [discipline, spec] of Object.entries(ROUTE_DISCIPLINES)) {
    assert.equal(routeLayerName(discipline, true), `M-CAND-${spec.suffix}`);
    // 每条路线至少一条线 + 一条文字
    assert.ok((result.stats[`M-CAND-${spec.suffix}`] ?? 0) >= 2, `${discipline} 应落在 M-CAND-${spec.suffix}`);
  }
  // 路线本体不落设备点层
  assert.equal(result.stats[DXF_LAYERS.M_ROUTE[0]], undefined);
  for (const e of parseEntities(result.dxf).filter((x) => x.type === 'LINE' && x['8'] === DXF_LAYERS.M_CAND[0])) {
    assert.fail(`M-CAND 不应有路线几何：${JSON.stringify(e)}`);
  }
});

test('project-dxf: 正式路线同样按专业进 M-ROUTE-<后缀>（隔离规则未动：pending 仍候选）', () => {
  const result = buildProjectDxf({ house: house(), mep: mepWith([
    // 物理路线 + confirmed + 非 gravity → 不候选 → M-ROUTE-C
    { id: 'r_formal', layer: 'condensate', status: 'confirmed', construction_status: 'confirmed', route_kind: 'physical', method: 'pump_drain',
      from: { x: 0, z: 0 }, to: { x: 2, z: 0 }, via: [] },
    { id: 'r_pending', layer: 'strong_power', status: 'confirmed', construction_status: 'pending',
      from: { x: 0, z: 1 }, to: { x: 2, z: 1 }, via: [] },
  ]) });
  assert.deepEqual(result.errors, []);
  assert.ok((result.stats['M-ROUTE-C'] ?? 0) >= 2, '正式冷凝水应落 M-ROUTE-C');
  assert.equal(result.stats['M-ROUTE-E'], undefined, 'pending 强电不得进正式层');
  assert.ok((result.stats['M-CAND-E'] ?? 0) >= 2, 'pending 强电应落 M-CAND-E');
});

test('project-dxf: 显式管架随路线图层导出，候选路线仍隔离 M-CAND', () => {
  const supports = [0.15, 0.39, 0.63].map((at_m) => ({
    segment: 0, at_m, kind: 'pipe_stand', vibration_isolated: true, protective_sleeve: true, note: '合成支架',
  }));
  const base = {
    layer: 'refrigerant', route_kind: 'physical', method: 'insulated_copper_trunk', diameter: 0.032,
    from: { x: 0, z: 0, y: 0.70 }, to: { x: 0.78, z: 0, y: 0.70 }, from_height: 0.70, to_height: 0.70, via: [], supports,
  };
  const result = buildProjectDxf({ house: house(), mep: mepWith([
    { ...base, id: 'r_formal', status: 'confirmed', construction_status: 'confirmed' },
    { ...base, id: 'r_pending', status: 'pending', construction_status: 'pending' },
  ]) });
  assert.deepEqual(result.errors, []);
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT');
  assert.equal(texts.filter((e) => e['8'] === 'M-ROUTE-R' && (e['1'] ?? '').startsWith('r_formal:S')).length, 3);
  assert.equal(texts.filter((e) => e['8'] === 'M-CAND-R' && (e['1'] ?? '').startsWith('r_pending:S')).length, 3);
  assert.equal(texts.filter((e) => e['8'] === 'M-CAND-R' && (e['1'] ?? '').startsWith('r_formal:S')).length, 0);
});

test('project-dxf: alteration_penetrations 随 canonical route 画孔位圆与孔径/标高', () => {
  const route = { id: 'r_water', layer: 'water_supply', status: 'pending', construction_status: 'pending', from: { x: 0, z: 0, y: 0.5 }, to: { x: 2, z: 0, y: 0.5 }, via: [] };
  const coordination = {
    version: '1', status: 'ok', layers: {}, routes: [route], junctions: [],
    alteration_penetrations: [{ id: 'h1', route_id: 'r_water', wall: 'w', height: 0.5, hole_diameter: 0.08, service: 'water_hot', label: '热水孔', status: 'pending', construction_status: 'pending', seal: '防火封堵', repair: '修补', note: 'test' }],
  } as never;
  const result = buildProjectDxf({
    house: house(),
    mep: {
      coordination,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [], pointWalls: new Map([['w', { id: 'w', thickness: 0.2, line_datum: 'centerline', segments: [{ x1: 1, z1: -1, x2: 1, z2: 1 }] }]]) } as never,
    },
  });
  assert.deepEqual(result.errors, []);
  const circles = parseEntities(result.dxf).filter((e) => e.type === 'CIRCLE' && e['8'] === 'M-CAND-S');
  assert.ok(circles.some((e) => Math.abs(Number(e['40']) - 40) < 1e-6), 'φ80 孔应画半径 40mm 圆');
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT' && e['8'] === 'M-CAND-S');
  assert.ok(texts.some((e) => (e['1'] ?? '').includes('h1 φ80 H0.50')), '孔位文字应含编号、孔径和标高');
});

test('project-dxf: alteration_penetrations 缺墙几何时 fail-closed，不静默漏孔', () => {
  const route = { id: 'r_water', layer: 'water_supply', status: 'pending', construction_status: 'pending', from: { x: 0, z: 0, y: 0.5 }, to: { x: 2, z: 0, y: 0.5 }, via: [] };
  const coordination = {
    version: '1', status: 'ok', layers: {}, routes: [route], junctions: [],
    alteration_penetrations: [{ id: 'h1', route_id: 'r_water', wall: 'missing_wall', height: 0.5, hole_diameter: 0.08, service: 'water_hot', label: '热水孔', status: 'pending', construction_status: 'pending', seal: '防火封堵', repair: '修补', note: 'test' }],
  } as never;
  const result = buildProjectDxf({
    house: house(),
    mep: {
      coordination,
      sources: { electrical: [], plumbing: [], ceiling: [], hvacAnchors: [], hvacTerminals: [], outdoor: [], pointWalls: new Map() } as never,
    },
  });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /h1/);
  assert.match(result.errors[0], /missing_wall/);
});

test('project-dxf: 专业不在表里 → errors 点名路线 id，不归默认层、不抛未捕获异常', () => {
  const result = buildProjectDxf({ house: house(), mep: mepWith([
    { id: 'r_known', layer: 'strong_power', status: 'pending', construction_status: 'pending', from: { x: 0, z: 0 }, to: { x: 2, z: 0 }, via: [] },
    { id: 'r_unknown', layer: 'unknown_discipline', status: 'pending', construction_status: 'pending', from: { x: 0, z: 1 }, to: { x: 2, z: 1 }, via: [] },
  ]) });
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0], /r_unknown/);
  assert.match(result.errors[0], /unknown_discipline/);
  assert.match(result.errors[0], /未知管线专业/);
  const layers = new Set(parseEntities(result.dxf).map((e) => e['8']));
  assert.equal(layers.has(DXF_LAYERS.M_CAND[0]) && parseEntities(result.dxf).some((e) => e['8'] === DXF_LAYERS.M_CAND[0] && e.type === 'LINE'), false, '不得有 LINE 落 M-CAND');
  assert.ok((result.stats['M-CAND-E'] ?? 0) >= 2, '已知专业照常导出');
  assert.throws(() => routeLayerName('plumbing' as never, true), /未知管线专业/);
});

test('project-dxf: 排水 / 冷凝水 / 燃气 / 排烟子图层为 DASHED，其余 CONTINUOUS；LTYPE 表真实定义 DASHED', () => {
  const result = buildProjectDxf({ house: house(), mep: mepWith([]) });
  const layers = tableRecords(result.dxf, 'LAYER');
  const lt = (name: string) => layers.find((l) => l['2'] === name)?.['6'];
  assert.equal(lt('M-CAND-D'), 'DASHED');
  assert.equal(lt('M-CAND-C'), 'DASHED');
  assert.equal(lt('M-CAND-G'), 'DASHED');
  assert.equal(lt('M-CAND-F'), 'DASHED');
  assert.equal(lt('M-ROUTE-D'), 'DASHED');
  assert.equal(lt('M-CAND-E'), 'CONTINUOUS');
  assert.equal(lt(DXF_LAYERS.WALL_DEMO[0]), 'DASHED');
  const ltypes = tableRecords(result.dxf, 'LTYPE');
  const dashed = ltypes.find((l) => l['2'] === 'DASHED');
  assert.ok(dashed, 'LTYPE 表须有 DASHED');
  assert.equal(dashed['73'], '2');
  // 两个元素：一正一负。同组码 49 出现两次，直接扫组码对。
  const els: number[] = [];
  const lines = result.dxf.split('\n').map((l) => l.trim());
  let inDashed = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (lines[i] === '2') inDashed = lines[i + 1] === 'DASHED';
    else if (inDashed && lines[i] === '49') els.push(Number(lines[i + 1]));
    else if (inDashed && lines[i] === '0') inDashed = false;
  }
  assert.deepEqual(els.length, 2, `DASHED 须恰两个元素：${els}`);
  assert.ok(els[0] > 0 && els[1] < 0, `DASHED 须有落笔段与空段：${els}`);
});

// --- 4. 零长度线 ---

test('project-dxf: 竖直段（平面同点、高度不同）不画零长度 LINE，改画升降符号（圆 + 起终标高）', () => {
  const result = buildProjectDxf({ house: house(), mep: mepWith([
    { id: 'r_rise', layer: 'strong_power', status: 'pending', construction_status: 'pending', from: { x: 0, z: 0 }, to: { x: 2, z: 0 }, via: [
      { x: 1, z: 0, y: 2.5 }, { x: 1, z: 0, y: 0.3 },
    ] },
  ]) });
  assert.deepEqual(result.errors, []);
  const entities = parseEntities(result.dxf);
  const lines = linesOn(entities, 'M-CAND-E');
  assert.equal(lines.length, 2, '两段平面线：0→1、1→2');
  assert.ok(lines.every(([x1, y1, x2, y2]) => Math.hypot(x2 - x1, y2 - y1) > 1), '不得有零长度线');
  // 升降符号：半径 60 的圆在 (1000, 0)
  const circles = entities.filter((e) => e.type === 'CIRCLE' && e['8'] === 'M-CAND-E');
  assert.equal(circles.length, 1);
  assert.equal(circles[0]['40'], '60.0000');
  assert.equal(circles[0]['10'], '1000.0000');
  const rise = textsOn(entities, 'M-CAND-E').find((t) => t.text.includes('2.50') && t.text.includes('0.30'));
  assert.ok(riseText(rise), `应有起终标高文字，得到 ${JSON.stringify(textsOn(entities, 'M-CAND-E'))}`);
});

function riseText(t: { text: string } | undefined): boolean {
  return t !== undefined && /H2\.50.*0\.30/.test(t.text);
}

test('project-dxf: 整条路线都竖直时照旧画圆（半径 100）+ 标高', () => {
  const result = buildProjectDxf({ house: house(), mep: mepWith([
    { id: 'r_vert', layer: 'drainage', status: 'pending', construction_status: 'pending', from: { x: 1, z: 1 }, to: { x: 1, z: 1 }, via: [] },
  ]) });
  assert.deepEqual(result.errors, []);
  const entities = parseEntities(result.dxf);
  assert.equal(linesOn(entities, 'M-CAND-D').length, 0);
  const circles = entities.filter((e) => e.type === 'CIRCLE' && e['8'] === 'M-CAND-D');
  assert.equal(circles.length, 1);
  assert.equal(circles[0]['40'], '100.0000');
});

test('project-dxf: 全图无零长度 LINE（墙 + 圆角幕墙 + 路线）', () => {
  const result = buildProjectDxf({
    house: house([
      { type: 'wall', id: 'w1', x1: 0, z1: 0, x2: 4, z2: 0, thickness: 0.12, line_datum: 'centerline' } as SceneElement,
      { type: 'curtain_run', id: 'c1', points: [{ x: 0, z: 2 }, { x: 2, z: 2, radius: 0.5 }, { x: 2, z: 4 }], closed: false, height: 2.4 } as SceneElement,
    ]),
    mep: mepWith([
      { id: 'r_a', layer: 'strong_power', status: 'pending', construction_status: 'pending', from: { x: 0.5, z: 0.5 }, to: { x: 0.5, z: 0.5 }, via: [{ x: 0.5, z: 0.5, y: 2.5 }] },
      { id: 'r_b', layer: 'water_supply', status: 'pending', construction_status: 'pending', from: { x: 1, z: 0.5 }, to: { x: 1, z: 0.5 }, via: [{ x: 1, z: 0.5, y: 2.5 }, { x: 3, z: 0.5, y: 2.5 }] },
    ]),
  });
  assert.deepEqual(result.errors, []);
  const zero = parseEntities(result.dxf).filter((e) => e.type === 'LINE' && e['10'] === e['11'] && e['20'] === e['21']);
  assert.deepEqual(zero, [], `不得有零长度 LINE：${JSON.stringify(zero.map((e) => e['8']))}`);
});

test('project-dxf: DxfWriter.addLine 零长度直接拒写', () => {
  const result = buildProjectDxf({ house: house([{ type: 'wall', id: 'w0', x1: 0, z1: 0, x2: 0, z2: 0, thickness: 0.12, line_datum: 'centerline' } as SceneElement]), mep: mepWith([]) });
  const zero = parseEntities(result.dxf).filter((e) => e.type === 'LINE' && e['10'] === e['11'] && e['20'] === e['21']);
  assert.deepEqual(zero, []);
});

// --- 5. 墙双面线 ---

test('project-dxf: 墙按自己的 thickness 画两条面线，间距 = thickness；洞口处断开且封头跨墙厚', () => {
  const result = buildProjectDxf({ house: house([
    { type: 'wall', id: 'w_thick', x1: 0, z1: 0, x2: 4, z2: 0, thickness: 0.2, line_datum: 'centerline' } as SceneElement,
    { type: 'wall', id: 'w_door', x1: 0, z1: 2, x2: 4, z2: 2, thickness: 0.12, line_datum: 'centerline',
      openings: [{ id: 'op1', type: 'door', x: 2, z: 2, width: 0.9, height: 2.1 }] } as SceneElement,
  ]) });
  assert.deepEqual(result.errors, []);
  const entities = parseEntities(result.dxf);
  const thick = linesOn(entities, DXF_LAYERS.WALL[0]).filter((l) => l[1] === l[3]);
  const ys = new Set(thick.map((l) => l[1]));
  // w_thick：两条面线 y = ±100（0.2m / 2）；w_door：y = -2000 ± 60
  assert.ok(ys.has(100) && ys.has(-100), `w_thick 面线应在 ±100：${[...ys]}`);
  assert.ok(ys.has(-1940) && ys.has(-2060), `w_door 面线应在 -1940/-2060：${[...ys]}`);
  // w_door 的面线在洞口 (1550, 2450) 处断开：每侧两段
  for (const y of [-1940, -2060]) {
    assert.equal(thick.filter((l) => l[1] === y).length, 2, `y=${y} 应被门洞切成两段`);
  }
  // 封头：A-OPENING 上横跨墙厚（长 120）的短线 ×2 端
  // 封头：每个洞口端点向两侧各画半墙厚（60），两半合起来横跨墙厚 120；两端共 4 条半线。
  const caps = linesOn(entities, DXF_LAYERS.OPENING[0]).filter((l) => Math.abs(Math.hypot(l[2] - l[0], l[3] - l[1]) - 60) < 1e-6);
  assert.equal(caps.length, 4, `封头每端两条半线（±60），共 4：${caps.length}`);
  for (const x of [1550, 2450]) {
    const at = caps.filter((l) => l[0] === x);
    assert.equal(at.length, 2, `x=${x} 应有两条半线`);
    const ysAt = at.flatMap((l) => [l[1], l[3]]);
    assert.ok(Math.max(...ysAt) - Math.min(...ysAt) === 120, `x=${x} 封头合起来须横跨墙厚 120：${ysAt}`);
  }
});

test('project-dxf: 剪力墙双面线 + 实体填充 + 图层线宽 60；待拆墙双面线在 DASHED 层', () => {
  const result = buildProjectDxf({ house: house([
    { type: 'wall', id: 'w_shear', x1: 0, z1: 0, x2: 4, z2: 0, thickness: 0.12, line_datum: 'centerline', structure: 'shear', structure_status: 'confirmed' } as SceneElement,
    { type: 'wall', id: 'w_demo', x1: 0, z1: 2, x2: 2, z2: 2, thickness: 0.12, line_datum: 'centerline', demolish: true } as SceneElement,
  ]) });
  const entities = parseEntities(result.dxf);
  assert.equal(linesOn(entities, DXF_LAYERS.WALL_SHEAR[0]).length, 4, '两条面线 + 两端封头');
  assert.equal(entities.filter((e) => e.type === 'SOLID' && e['8'] === DXF_LAYERS.WALL_SHEAR[0]).length, 16, '4000mm / 500 = 8 格 × 2 三角');
  assert.equal(linesOn(entities, DXF_LAYERS.WALL_DEMO[0]).length, 4, '待拆墙同样双面线');
  const shear = tableRecords(result.dxf, 'LAYER').find((l) => l['2'] === DXF_LAYERS.WALL_SHEAR[0]);
  assert.equal(shear?.['370'], '60');
});

test('project-dxf: wall_run 同样按 thickness 画双面线；suppressed 墙不画实体墙', () => {
  const result = buildProjectDxf({ house: house([
    { type: 'wall_run', id: 'run1', points: [{ x: 0, z: 0 }, { x: 2, z: 0 }], height: 1.05, thickness: 0.12, line_datum: 'centerline' } as SceneElement,
  ]) });
  const lines = linesOn(parseEntities(result.dxf), DXF_LAYERS.WALL[0]);
  const ys = new Set(lines.map((l) => l[1]));
  assert.ok(ys.has(60) && ys.has(-60), `wall_run 面线应在 ±60：${[...ys]}`);
});

// --- 2. 路线文字 ---

test('project-dxf: 路线文字只写「编号 + 规格 + 标高」，不带「候选-非放线依据」后缀，长度 ≤ ROUTE_TEXT_MAX_CHARS', () => {
  const result = buildProjectDxf({ house: house(), mep: mepWith([
    // 单测绕过 zod / endpoint sources：to 的 y 要显式给（生产路径由端点源解出）。
    { id: 'r_short', layer: 'strong_power', status: 'pending', construction_status: 'pending', label: '客厅空调电源（hvac_power_living；DEC 补 ≤30mA 漏保）', diameter: 0.025, from_height: 2.55, to_height: 2.55,
      from: { x: 0, z: 0 }, to: { x: 3, z: 0 }, via: [] },
  ]) });
  const texts = textsOn(parseEntities(result.dxf), 'M-CAND-E');
  assert.equal(texts.length, 1);
  assert.equal(texts[0].text, 'r_short φ25 H2.55');
  assert.ok(!texts[0].text.includes('非放线依据'));
  assert.ok(texts[0].text.length <= ROUTE_TEXT_MAX_CHARS);
});

test('project-dxf: 声明实际配管规格优先于协调包络直径', () => {
  const spec = 'φ19×1.0/φ9.52×0.8→φ16×1.0/φ9.52×0.8';
  const result = buildProjectDxf({ house: house(), mep: mepWith([
    { id: 'refrigerant-trunk', layer: 'refrigerant', status: 'inferred', construction_status: 'pending', diameter: 0.032, spec, from_height: 0.70, to_height: 2.60,
      from: { x: 0, z: 0 }, to: { x: 3, z: 0 }, via: [] },
  ]) });
  const texts = textsOn(parseEntities(result.dxf), 'M-CAND-R');
  assert.equal(texts.length, 1);
  assert.equal(texts[0].text, `refrigerant-trunk ${spec} H0.70→2.60`);
  assert.ok(!texts[0].text.includes('φ32'), '32mm 只作协调包络，不得冒充实际管径');
  assert.ok(texts[0].text.length <= ROUTE_TEXT_MAX_CHARS);
});

test('project-dxf: 同位置多条路线文字按 1.6 倍字高竖排错开，且垂直偏移不压线', () => {
  const result = buildProjectDxf({ house: house(), mep: mepWith([
    { id: 'r1', layer: 'strong_power', status: 'pending', construction_status: 'pending', from: { x: 0, z: 0 }, to: { x: 3, z: 0 }, via: [] },
    { id: 'r2', layer: 'strong_power', status: 'pending', construction_status: 'pending', from: { x: 0, z: 0 }, to: { x: 3, z: 0 }, via: [] },
    { id: 'r3', layer: 'strong_power', status: 'pending', construction_status: 'pending', from: { x: 0, z: 0 }, to: { x: 3, z: 0 }, via: [] },
  ]) });
  const texts = textsOn(parseEntities(result.dxf), 'M-CAND-E');
  assert.equal(texts.length, 3);
  const ys = texts.map((t) => t.y).sort((a, b) => a - b);
  for (let i = 1; i < ys.length; i += 1) assert.ok(ys[i] - ys[i - 1] >= 100 * 1.5, `行距须 ≥ 1.5 倍字高：${ys}`);
  // 文字在 y=0 线的上方一侧（偏移 160），不压线
  for (const t of texts) assert.ok(t.y >= 160 - 1e-6, `文字底须离线 ≥ 160：${t.y}`);
});

test('project-dxf: 点位圈重合时圈心不动、只错开文字（同墙同 along）', () => {
  const wall = { type: 'wall', id: 'w_n', x1: 0, z1: 0, x2: 4, z2: 0, thickness: 0.12, line_datum: 'centerline' } as SceneElement;
  const pts = ['a', 'b', 'c'].map((id) => ({ id, type: 'socket', wall: 'w_n', wall_side: 'south', along: 2, height: 0.3 }));
  const result = buildProjectDxf({ house: { ...house([wall]), electrical: pts as never } });
  assert.deepEqual(result.errors, []);
  const entities = parseEntities(result.dxf);
  const circles = entities.filter((e) => e.type === 'CIRCLE' && e['8'] === DXF_LAYERS.E_POWER[0]);
  assert.equal(circles.length, 3);
  assert.equal(new Set(circles.map((c) => `${c['10']},${c['20']}`)).size, 1, '三个圈心同点（圈的位置不许动）');
  assert.equal(circles[0]['40'], '100.0000');
  const texts = textsOn(entities, DXF_LAYERS.E_POWER[0]);
  assert.equal(new Set(texts.map((t) => t.y)).size, 3, '三条文字应各占一行');
});

// --- 3. 图例 ---

test('project-dxf: 图例存在——图名 + 每个专业子图层一行（色号/线型/中文专业名/正式或候选）+「候选图层非放线依据」，位于 D-NOTES 之上且不压任何 A-* 几何（验收裁定①）', () => {
  // 夹具必须带 A-* 几何（否则下面「图例不压 A-*」的循环一次都不执行、断言空转——
  // 第三轮复核①）。一道 4m 墙落在平面图区域内（x 0..4000, y ±60）。
  const result = buildProjectDxf({
    house: house([{ type: 'wall', id: 'w_plan', x1: 0, z1: 0, x2: 4, z2: 0, thickness: 0.12, line_datum: 'centerline' } as SceneElement]),
    mep: mepWith([]),
    notes: ['NOTE-A'],
  });
  const legend = textsOn(parseEntities(result.dxf), DXF_LAYERS.D_LEGEND[0]);
  assert.ok(legend.some((t) => t.text.includes('管线平面图')), '图名');
  for (const [discipline, spec] of Object.entries(ROUTE_DISCIPLINES)) {
    for (const candidate of [true, false]) {
      const name = candidate ? `M-CAND-${spec.suffix}` : `M-ROUTE-${spec.suffix}`;
      // 按行尾的图层名精确找：`M-CAND-S` 是 `M-CAND-SA` 的子串，用 includes 会依赖图例的行序而找错行。
      const row = legend.find((t) => t.text.trim().endsWith(name));
      assert.ok(row, `图例应有 ${name}`);
      assert.ok(row.text.includes(spec.name), `${name} 行应有中文专业名 ${spec.name}：${row.text}`);
      assert.ok(row.text.includes(`色号${spec.color}`));
      assert.ok(row.text.includes(candidate ? '候选' : '正式'));
      assert.ok(row.text.includes(spec.linetype === 'DASHED' ? '虚线' : '实线'));
      assert.ok(!row.text.includes(discipline), '图例写中文专业名，不写英文 key');
    }
  }
  assert.ok(legend.some((t) => t.text.includes('候选图层非放线依据')));
  const notes = textsOn(parseEntities(result.dxf), DXF_LAYERS.D_NOTES[0]);
  // 验收裁定①：任务书「D-NOTES 下面」与图面几何冲突（D-NOTES 下面就是平面图）——改回之上。
  // 硬断言 1：图例全部文字的 minY > D-NOTES 全部文字的 maxY（整块在说明之上，不隔层）。
  const legendMaxY = Math.max(...legend.map((t) => t.y));
  const legendMinY = Math.min(...legend.map((t) => t.y));
  const notesMaxY = Math.max(...notes.map((t) => t.y));
  assert.ok(legendMinY > notesMaxY, `图例须整块在 D-NOTES 之上：legend minY=${legendMinY} notes maxY=${notesMaxY}`);
  // 硬断言 2：图例在说明之上且**紧贴**——限制句是图例最下一行，与说明顶端的间距 ≤ 一行高
  // D-NOTES 行距 = 字高×4 = 400；图例最下一行（限制句）与末条说明只隔一个行距即「紧贴」
  assert.ok(legendMinY - notesMaxY <= 400 + 1e-6, `图例须紧贴 D-NOTES：gap=${legendMinY - notesMaxY}`);
  // 硬断言 3：图例（D-LEGEND 全部实体，含样线）的包围盒不得与任何 A-* 图层几何的包围盒相交。
  // 前置守卫（第三轮复核①）：A-* 必须非空，否则下面的循环空转、断言永不求值。
  const all = parseEntities(result.dxf);
  const archLayers = new Set(all.filter((e) => (e['8'] ?? '').startsWith('A-')).map((e) => e['8']!));
  assert.ok(archLayers.size > 0, '夹具须含 A-* 图层几何，否则本条断言空转');
  assert.ok(archLayers.has(DXF_LAYERS.WALL[0]), '夹具须含墙体（平面图区域内的 A-* 实体）');
  const legendEntities = all.filter((e) => e['8'] === DXF_LAYERS.D_LEGEND[0]);
  const legendBox = entityBox(legendEntities);
  assert.ok(legendBox, '图例应有实体');
  for (const [x0, y0, x1, y1] of [legendBox]) {
    for (const layer of archLayers) {
      const box = entityBox(all.filter((e) => e['8'] === layer));
      if (!box) continue;
      assert.ok(x1 < box[0] || box[2] < x0 || y1 < box[1] || box[3] < y0,
        `图例不得与 ${layer} 几何相交：legend=[${x0},${y0},${x1},${y1}] ${layer}=[${box}]`);
    }
  }
});

// --- 图例位置：真实配置集成（第三轮复核①：证明上面那条断言在真实导出上会被求值）---

test('project-dxf: 真实配置导出——图例包围盒与全部 A-* 几何不相交，且图例 minY > 说明 maxY（集成）', () => {
  const catalog = ProjectCatalog.load('.');
  const overlay = parseOverlayFiles();
  const factsLoader = new ProjectRenderFactsLoader();
  factsLoader.load();
  const facts = factsLoader.getFacts();
  assert.ok(facts, 'render facts 须可加载（真实配置集成）');
  // 与 scripts/render/dxf/export-dxf.ts 同一装配（点位宿主墙索引单一产地）
  const dxfIndexes = buildPlacementIndexes({ geometry: { walls: catalog.getWalls() },
    furnishings: catalog.getFurnishings(),
    anchors: { rooms: new Map(catalog.getRooms().map((room) => [room.id, room])) },
  });
  const mepSources = endpointSourcesFromFacts(facts, dxfIndexes.pointWalls, dxfIndexes.mountHosts);
  const result = buildProjectDxf({
    house: {
      rooms: catalog.getRooms(),
      furnishings: catalog.getFurnishingsForPhase('full'),
      electrical: facts.electrical,
      ceilingZones: facts.ceiling,
      sceneElements: mergeSceneElements(catalog.getWalls(), overlay),
      anchorWalls: catalog.getWalls(),
    },
    plumbing: facts.plumbing,
    mep: { coordination: loadMepCoordinationConfig(), sources: mepSources },
    notes: ['PHASE: full (all furnishings)'],
  });
  assert.deepEqual(result.errors, [], '真实配置导出不得有 errors');
  const all = parseEntities(result.dxf);
  const legendBox = entityBox(all.filter((e) => e['8'] === DXF_LAYERS.D_LEGEND[0]));
  assert.ok(legendBox, '真实导出须有图例');
  const notes = textsOn(all, DXF_LAYERS.D_NOTES[0]);
  assert.ok(notes.length > 0, '真实导出须有说明');
  assert.ok(legendBox![1] > Math.max(...notes.map((t) => t.y)), `图例须整块在说明之上：legend minY=${legendBox![1]} notes maxY=${Math.max(...notes.map((t) => t.y))}`);
  const archLayers = new Set(all.filter((e) => (e['8'] ?? '').startsWith('A-')).map((e) => e['8']!));
  assert.ok(archLayers.size >= 5, `真实导出应有多个 A-* 图层：${[...archLayers]}`);
  let compared = 0;
  for (const layer of archLayers) {
    const box = entityBox(all.filter((e) => e['8'] === layer));
    if (!box) continue;
    compared += 1;
    assert.ok(legendBox![2] < box[0] || box[2] < legendBox![0] || legendBox![3] < box[1] || box[3] < legendBox![1],
      `真实导出图例不得与 ${layer} 几何相交：legend=[${legendBox}] ${layer}=[${box}]`);
  }
  assert.ok(compared >= 5, `须真有几个 A-* 图层参与比较（防空转）：${compared}`);
});

// --- 6. 编码声明自洽 ---

test('project-dxf: 文件为 DXF 2007（AC1021），$DWGCODEPAGE=ANSI_1252 占位，字节 UTF-8——声明与实际一致', () => {
  const result = buildProjectDxf({ house: house(), mep: mepWith([]) });
  assert.match(result.dxf, /\$ACADVER\n1\nAC1021\n/);
  assert.match(result.dxf, /\$DWGCODEPAGE\n3\nANSI_1252\n/);
  assert.ok(!result.dxf.includes('ANSI_936'), '不再声明 ANSI_936（GBK）');
  assert.ok(result.dxf.includes('图例'), '中文 TEXT 原样 UTF-8 写出');
});

test('project-dxf: labels: ascii 仍可用——图例/标注剥离中文、限制语转英文', () => {
  const result = buildProjectDxf({ house: house(), mep: mepWith([
    { id: 'r_ascii', layer: 'drainage', status: 'pending', construction_status: 'pending', from: { x: 0, z: 0 }, to: { x: 2, z: 0 }, via: [] },
  ]), labels: 'ascii' });
  const texts = parseEntities(result.dxf).filter((e) => e.type === 'TEXT').map((e) => e['1'] ?? '');
  assert.ok(texts.every((t) => /^[\x20-\x7E]*$/.test(t)), `ascii 模式不得有非 ASCII 文字：${texts.find((t) => /[^\x20-\x7E]/.test(t))}`);
  assert.ok(texts.some((t) => t.includes('CANDIDATE LAYERS')), '限制语以英文交付');
  assert.ok(texts.includes('FLOOR PLAN - MEP ROUTES (1:1 mm, NORTH UP)'), '图名英文退路');
});

// --- 7. 流向箭头 ---

test('project-dxf: 重力排水画流向箭头（实心三角，指向 to）；pump_drain 等非重力 method 不画', () => {
  const result = buildProjectDxf({ house: house(), mep: mepWith([
    { id: 'r_g', layer: 'drainage', status: 'pending', construction_status: 'pending', method: 'gravity_floor_drain', slope: 0.01, from_height: 0.3,
      from: { x: 0, z: 0 }, to: { x: 2, z: 0 }, via: [] },
    { id: 'r_ng', layer: 'drainage', status: 'pending', construction_status: 'pending', method: 'pump_drain',
      from: { x: 0, z: 1 }, to: { x: 2, z: 1 }, via: [] },
  ]) });
  const solids = parseEntities(result.dxf).filter((e) => e.type === 'SOLID' && e['8'] === 'M-CAND-D');
  assert.equal(solids.length, 1, `只重力路线有箭头：${solids.length}`);
  const s = solids[0];
  // 箭头在最长段中点 (1000, 0)，尖端朝 +x（to）
  const xs = [Number(s['10']), Number(s['11']), Number(s['13'])];
  assert.ok(Math.abs(Math.max(...xs) - 1090) < 1e-6, `尖端应在 x=1090：${xs}`);
  assert.ok(Math.abs(Math.min(...xs) - 910) < 1e-6, `底边应在 x=910：${xs}`);
  const ys = [Number(s['20']), Number(s['21']), Number(s['23'])];
  assert.ok(Math.abs(Math.max(...ys) - 60) < 1e-6 && Math.abs(Math.min(...ys) + 60) < 1e-6, `半宽 60：${ys}`);
});

test('project-dxf: 冷凝水 pump 路线不画箭头（method 非重力，不猜方向）', () => {
  const result = buildProjectDxf({ house: house(), mep: mepWith([
    { id: 'r_pump', layer: 'condensate', status: 'pending', construction_status: 'pending', method: 'pump_condensate_candidate', from_height: 2.7,
      from: { x: 0, z: 0 }, to: { x: 2, z: 0 }, via: [] },
  ]) });
  assert.equal(parseEntities(result.dxf).filter((e) => e.type === 'SOLID').length, 0);
});

// --- 复核补测（2026-11-30 独立复核）---

test('project-dxf: 点位文字只许竖排错开（横移恒为 0），挪动过的文字必带引线指回圈心', () => {
  const wall = { type: 'wall', id: 'w_n', x1: 0, z1: 0, x2: 4, z2: 0, thickness: 0.12, line_datum: 'centerline' } as SceneElement;
  // 13 个点位同一面墙同一 along（圈心重合）：竖排只有 11 个槽位（maxStack=10 + 原位），
  // 第 12/13 条在 maxHorizontalMm>0 时必然被横移——这条断言就是钉「横移恒为 0」的探针。
  const pts = Array.from({ length: 13 }, (_, i) => ({ id: `p${i}`, type: 'socket', wall: 'w_n', wall_side: 'south', along: 2, height: 0.3 }));
  // 夹具与实现绑死（第三轮复核②）：同 along 的点数必须 > 竖排槽位数（maxStack + 1），
  // 否则第 maxStack+2 条起没有竖排位可去、「横移恒为 0」这条断言就空转——maxStack 一旦
  // 被调大，这里先红（夹具太小），而不是让横移悄悄发生。
  assert.ok(pts.length > POINT_LABEL_OPTIONS.maxStack + 1,
    `夹具点数须 > 竖排槽位数（maxStack+1=${POINT_LABEL_OPTIONS.maxStack + 1}），否则横移断言空转：${pts.length}`);
  const result = buildProjectDxf({ house: { ...house([wall]), electrical: pts as never } });
  const entities = parseEntities(result.dxf);
  const texts = textsOn(entities, DXF_LAYERS.E_POWER[0]);
  const circles = entities.filter((e) => e.type === 'CIRCLE' && e['8'] === DXF_LAYERS.E_POWER[0]);
  assert.equal(circles.length, 13);
  const [cx, cy] = [Number(circles[0]['10']), Number(circles[0]['20'])];
  // 横移**恒为 0**（POINT_LABEL_OPTIONS.maxHorizontalMm = 0）：横移一档就是「文字宽 + 字高」，
  // 长标注 2m+，2026-11-30 复核实测最远被横移 10.5m、标注与点位完全对不上。故只许竖排；
  // 竖排槽位用完也宁可叠在原竖排位（宁叠不飘），由引线指回圈心。
  for (const t of texts) {
    assert.equal(t.x, cx + 100, `点位文字横移须恒为 0：${t.text} dx=${t.x - cx - 100}`);
    assert.ok(t.y - (cy + 100) <= 100 * 1.6 * 10 + 1e-6, `竖排须 ≤ 10 档：${t.text} dy=${t.y - cy - 100}`);
  }
  // 被挪动（位移 > 1mm）的文字都要有引线：从圈心到文字左沿中点
  const leaders = linesOn(entities, DXF_LAYERS.E_POWER[0]).filter((l) => Math.abs(l[0] - cx) < 1e-6 && Math.abs(l[1] - cy) < 1e-6);
  const moved = texts.filter((t) => Math.hypot(t.x - (cx + 100), t.y - (cy + 100)) > 1);
  assert.ok(moved.length >= 10, `13 个同 along 点至少 10 条文字要挪：${moved.length}`);
  assert.equal(leaders.length, moved.length, `每条挪过的文字一条引线：leaders=${leaders.length} moved=${moved.length}`);
  for (const l of leaders) {
    // 引线终点 = 文字左沿外 0.2 倍字高（100 → 20mm）、左沿中点高度
    const t = texts.find((x) => Math.abs(x.x - 20 - l[2]) < 1e-6 && Math.abs(x.y + 50 - l[3]) < 1e-6);
    assert.ok(t, `引线终点须停在文字左沿外：${l}`);
  }
});


test('project-dxf: 路线文字被避让挪动时带引线回到自己的线（不挪则无引线）', () => {
  // 单条路线：文字垂直偏移 1.6 倍字高后不与他人相撞 → 不挪 → 不画引线（引线只画在真的对不上时）
  const single = buildProjectDxf({ house: house(), mep: mepWith([
    { id: 'r_solo', layer: 'strong_power', status: 'pending', construction_status: 'pending', from: { x: 0, z: 0 }, to: { x: 3, z: 0 }, via: [] },
  ]) });
  const soloLines = linesOn(parseEntities(single.dxf), 'M-CAND-E');
  assert.deepEqual(soloLines, [[0, 0, 3000, 0]], '无引线：文字紧贴自己的线');
  assert.equal(textsOn(parseEntities(single.dxf), 'M-CAND-E').length, 1);
  assert.equal(textsOn(parseEntities(single.dxf), 'M-CAND-E')[0].y, 160, '文字在线上方 160（1.6 倍字高）');

  // 两条路线共用同一起点：第二条文字被顶开 → 必须有引线指回自己的线
  const shared = buildProjectDxf({ house: house(), mep: mepWith([
    { id: 'r_1', layer: 'strong_power', status: 'pending', construction_status: 'pending', from: { x: 0, z: 0 }, to: { x: 3, z: 0 }, via: [] },
    { id: 'r_2', layer: 'strong_power', status: 'pending', construction_status: 'pending', from: { x: 0, z: 0 }, to: { x: 3, z: 0 }, via: [] },
  ]) });
  const entities = parseEntities(shared.dxf);
  const lines = linesOn(entities, 'M-CAND-E');
  // 2 条路线线（重叠）+ 1 条引线（第二条文字竖排后仍与第一条相撞则再横移；本例竖排即可，故 1 条）
  assert.equal(lines.filter((l) => l[1] === 0 && l[3] === 0).length, 2, '两条路线线都在 y=0');
  const leaders = lines.filter((l) => !(l[1] === 0 && l[3] === 0));
  assert.equal(leaders.length, 1, `被挪的第二条文字须有 1 条引线：${JSON.stringify(leaders)}`);
  const leader = leaders[0];
  // 引线一端在最长段中点 (1500, 0)（线上），另一端在某条文字的左沿中点
  const texts = textsOn(entities, 'M-CAND-E');
  const onLine = (Math.abs(leader[0] - 1500) < 1e-6 && Math.abs(leader[1]) < 1e-6) || (Math.abs(leader[2] - 1500) < 1e-6 && Math.abs(leader[3]) < 1e-6);
  assert.ok(onLine, `引线一端须在 (1500,0)：${leader}`);
  assert.ok(texts.some((t) => (Math.abs(t.x - 20 - leader[2]) < 1e-6 && Math.abs(t.y + 50 - leader[3]) < 1e-6) || (Math.abs(t.x - 20 - leader[0]) < 1e-6 && Math.abs(t.y + 50 - leader[1]) < 1e-6)), `引线另一端须停在文字左沿外：${leader}`);
});

test('project-dxf: 有门洞的墙两端也画封头（墙收口不取决于有没有门）；洞口封头仍在 A-OPENING', () => {
  const result = buildProjectDxf({ house: house([
    { type: 'wall', id: 'w_door', x1: 0, z1: 0, x2: 4, z2: 0, thickness: 0.12, line_datum: 'centerline',
      openings: [{ id: 'op1', type: 'door', x: 2, z: 0, width: 0.9, height: 2.1 }] } as SceneElement,
    { type: 'wall', id: 'w_plain', x1: 0, z1: 3, x2: 4, z2: 3, thickness: 0.12, line_datum: 'centerline' } as SceneElement,
  ]) });
  const entities = parseEntities(result.dxf);
  const caps = (y: number) => linesOn(entities, DXF_LAYERS.WALL[0]).filter((l) => l[0] === l[2] && l[1] === y - 60 && l[3] === y + 60).length;
  assert.equal(caps(0), 2, 'w_door 两端 x=0/4000 各一条封头');
  assert.equal(caps(-3000), 2, 'w_plain 两端封头');
  assert.equal(linesOn(entities, DXF_LAYERS.OPENING[0]).length, 4, '洞口封头仍在 A-OPENING（4 条半线）');
});
