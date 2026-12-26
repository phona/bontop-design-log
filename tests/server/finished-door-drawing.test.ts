import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ProjectCatalog } from '../../server/project-catalog.js';
import { mergeSceneElements, parseOverlayFiles } from '../../server/overlay-merge.js';
import { buildProjectDxf, DXF_LAYERS, type ProjectDxfInput } from '../../shared/dxf/project-dxf.js';
import { buildFloorPlan, toSvg, type PlanLine, type PlanRect, type PlanText } from '../../shared/plan/floor-plan.js';
import type { SceneElement } from '../../shared/types.js';

const DXF_ENTITY_TYPES = new Set(['LINE', 'CIRCLE', 'ARC', 'TEXT', 'SOLID']);

function parseEntities(dxf: string): Array<Record<string, string>> {
  const lines = dxf.split('\n').map((line) => line.trim());
  const pairs: Array<[number, string]> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([Number(lines[i]), lines[i + 1]]);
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
    const [code, value] = pairs[i]!;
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

function linesOn(entities: Array<Record<string, string>>, layer: string): Array<[number, number, number, number]> {
  return entities
    .filter((entity) => entity.type === 'LINE' && entity['8'] === layer)
    .map((entity) => [Number(entity['10']), Number(entity['20']), Number(entity['11']), Number(entity['21'])] as [number, number, number, number]);
}

function textsOn(entities: Array<Record<string, string>>, layer: string): string[] {
  return entities.filter((entity) => entity.type === 'TEXT' && entity['8'] === layer).map((entity) => entity['1'] ?? '');
}

function textRecordsOn(entities: Array<Record<string, string>>, layer: string): Array<{ text: string; x: number; y: number; h: number }> {
  return entities.filter((entity) => entity.type === 'TEXT' && entity['8'] === layer)
    .map((entity) => ({ text: entity['1'] ?? '', x: Number(entity['10']), y: Number(entity['20']), h: Number(entity['40']) }));
}

function realDxf() {
  const catalog = ProjectCatalog.load('.');
  const sceneElements = mergeSceneElements(catalog.getWalls(), parseOverlayFiles());
  const result = buildProjectDxf({
    house: { rooms: catalog.getRooms(), furnishings: {}, electrical: [], ceilingZones: [], sceneElements, anchorWalls: catalog.getWalls() },
  });
  return { catalog, sceneElements, result, entities: parseEntities(result.dxf) };
}

function realPlan() {
  const catalog = ProjectCatalog.load('.');
  return buildFloorPlan({
    walls: catalog.getWalls(),
    sceneElements: mergeSceneElements(catalog.getWalls(), parseOverlayFiles()),
    rooms: catalog.getRooms(),
  });
}

const near = (actual: number, expected: number): boolean => Math.abs(actual - expected) < 0.001;

/** 真实配置六樘成品门（其中主卫只声明门扇高、无门扇宽）：切口/回填钉值均来自 finishedDoorOpenings 的实测投影。
 * 2026-12-24 全标准尺寸：卧室门扇850×2100（切口900×2150，d_bese原始宽885裁齐、侧边回填0；
 * d_mb/d_study切口=毛坯宽900、侧边回填0；d_bnw侧边80）、客卫门扇800×2040（切口850×2090、侧边15）。
 * side=0 的 sideRect 为锁边处零宽占位，断言侧按无侧边矩形处理。 */
const finishedDoors = [
  { id: 'd_bnw', wall: 'w_nw_south', rough: 980, cut: 900, side: 80, header: 295, leaf: 850, label: '850×2100', thickness: 205, axis: 'x' as const, center: -4052.5, ends: [4785.5, 5685.5], hinge: [5685.5, -4052.5], face: [5235.5, -4155], outside: [0, -1], sideRect: [4705.5, -4155, 80, 205], headerRect: [4785.5, -4155, 900, 205] },
  { id: 'd_mb', wall: 'w_strip_east', rough: 900, cut: 900, side: 0, header: 150, leaf: 850, label: '850×2100', thickness: 210, axis: 'y' as const, center: 4265.4, ends: [-4242.5, -5142.5], hinge: [4265.4, -4242.5], face: [4370.4, -4692.5], outside: [1, 0], sideRect: [4160.4, -5142.5, 210, 0], headerRect: [4160.4, -5142.5, 210, 900] },
  { id: 'd_bese', wall: 'w_be_west', rough: 885, cut: 885, side: 0, header: 315, leaf: 850, label: '850×2100', thickness: 200, axis: 'y' as const, center: 13470.4, ends: [-4430, -5315], hinge: [13470.4, -4430], face: [13370.4, -4872.5], outside: [-1, 0], sideRect: [13370.4, -5315, 200, 0], headerRect: [13370.4, -5315, 200, 885] },
  { id: 'd_study', wall: 'w_st_north', rough: 900, cut: 900, side: 0, header: 295, leaf: 850, label: '850×2100', thickness: 120, axis: 'x' as const, center: -5315, ends: [6160.4, 7060.4], hinge: [7060.4, -5315], face: [6610.4, -5255], outside: [0, 1], sideRect: [6160.4, -5375, 0, 120], headerRect: [6160.4, -5375, 900, 120] }, // 2026-12-15 合页改东端：合页 7.0604；2026-12-24 门扇850完成切口 x[6.1604,7.0604]
  { id: 'd_gbath', wall: 'w_gbath_south_entry', rough: 865, cut: 850, side: 15, header: 355, leaf: 800, label: '800×2040', thickness: 115, axis: 'x' as const, center: -4097.5, ends: [5815.4, 6665.4], hinge: [5815.4, -4097.5], face: [6240.4, -4155], outside: [0, -1], sideRect: [6665.4, -4155, 15, 115], headerRect: [5815.4, -4155, 850, 115] },
] as const;

function dxfFrameCapMatches(line: [number, number, number, number], spec: typeof finishedDoors[number]): boolean {
  const half = spec.thickness / 2;
  return spec.ends.some((end) => {
    if (spec.axis === 'x') {
      return near(line[0], end) && near(line[2], end)
        && (near(line[1], spec.center) || near(line[3], spec.center))
        && near(Math.abs(line[3] - line[1]), half);
    }
    return near(line[1], end) && near(line[3], end)
      && (near(line[0], spec.center) || near(line[2], spec.center))
      && near(Math.abs(line[2] - line[0]), half);
  });
}

function planFrameMatches(line: PlanLine, spec: typeof finishedDoors[number]): boolean {
  const half = spec.thickness / 2;
  return spec.ends.some((end) => {
    if (spec.axis === 'x') {
      return near(line.x1, end) && near(line.x2, end)
        && near(Math.min(line.y1, line.y2), spec.center - half)
        && near(Math.max(line.y1, line.y2), spec.center + half);
    }
    return near(line.y1, end) && near(line.y2, end)
      && near(Math.min(line.x1, line.x2), spec.center - half)
      && near(Math.max(line.x1, line.x2), spec.center + half);
  });
}

function rectMatches(rect: PlanRect, expected: readonly number[]): boolean {
  return near(rect.x, expected[0]) && near(rect.y, expected[1]) && near(rect.w, expected[2]) && near(rect.h, expected[3]);
}

interface TextBox { minX: number; minY: number; maxX: number; maxY: number }

function estimatedTextWidth(text: string, height: number): number {
  let units = 0;
  for (const char of text) units += (char.codePointAt(0) ?? 0) > 0x7f ? 1 : 0.55;
  return units * height;
}

function textBox(text: { text: string; x: number; y: number; h?: number; size?: number }): TextBox {
  const height = text.h ?? text.size!;
  const width = estimatedTextWidth(text.text, height);
  return { minX: text.x - width / 2, minY: text.y, maxX: text.x + width / 2, maxY: text.y + height };
}

function unionBox(boxes: TextBox[]): TextBox {
  return {
    minX: Math.min(...boxes.map((box) => box.minX)), minY: Math.min(...boxes.map((box) => box.minY)),
    maxX: Math.max(...boxes.map((box) => box.maxX)), maxY: Math.max(...boxes.map((box) => box.maxY)),
  };
}

function expandBox(box: TextBox, margin: number): TextBox {
  return { minX: box.minX - margin, minY: box.minY - margin, maxX: box.maxX + margin, maxY: box.maxY + margin };
}

function boxesOverlap(a: TextBox, b: TextBox): boolean {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
}

interface AnnotationGroup { id: string; spec: typeof finishedDoors[number]; boxes: TextBox[]; height: number }

/** 标注组里离墙最近的那条边：两行宽度不等（南北向墙）或上下堆叠方向不同（东西向墙）时，靠墙的不一定是同一行。 */
function nearEdges(group: AnnotationGroup, boxes: TextBox[] = group.boxes): number[] {
  if (group.spec.axis === 'x') {
    return group.spec.outside[1] >= 0 ? boxes.map((box) => box.minY) : boxes.map((box) => box.maxY);
  }
  return group.spec.outside[0] >= 0 ? boxes.map((box) => box.minX) : boxes.map((box) => box.maxX);
}

function annotationMetrics(group: AnnotationGroup): { push: number; shift: number; distance: number; alongOffset: number } {
  const union = unionBox(group.boxes);
  const lineHeight = 1.6 * group.height;
  if (group.spec.axis === 'x') {
    const outsideY = group.spec.outside[1] >= 0 ? 1 : -1;
    const nearEdgeY = outsideY > 0 ? Math.min(...nearEdges(group)) : Math.max(...nearEdges(group));
    const distance = outsideY * (nearEdgeY - group.spec.face[1]);
    const push = (distance - 120) / lineHeight;
    const shift = (union.minX + union.maxX) / 2 - (group.spec.ends[0] + group.spec.ends[1]) / 2;
    return { push, shift, distance, alongOffset: shift };
  }
  const outsideX = group.spec.outside[0] >= 0 ? 1 : -1;
  const nearEdgeX = outsideX > 0 ? Math.min(...nearEdges(group)) : Math.max(...nearEdges(group));
  const distance = outsideX * (nearEdgeX - group.spec.face[0]);
  const push = (distance - 120) / lineHeight;
  const midY = (group.spec.ends[0] + group.spec.ends[1]) / 2;
  const baseCenterY = midY - (group.boxes.length - 1) * 0.8 * group.height;
  const shift = (union.minY + union.maxY) / 2 - baseCenterY;
  return { push, shift, distance, alongOffset: (union.minY + union.maxY) / 2 - midY };
}

function assertAnnotationGroupsDoNotOverlap(groups: AnnotationGroup[]): void {
  const expanded = groups.map((group) => ({ group, box: expandBox(unionBox(group.boxes), group.height / 4) }));
  for (let i = 0; i < expanded.length; i += 1) {
    const metrics = annotationMetrics(expanded[i]!.group);
    assert.ok(Math.abs(metrics.push - Math.round(metrics.push)) < 1e-6 && metrics.push >= 0 && metrics.push <= 6,
      `${expanded[i]!.group.id}: 首行距离 ${metrics.distance} 不是 120 + n×1.6×字高（n=0..6）`);
    assert.ok(Math.abs(metrics.alongOffset) <= 500 + 1e-6,
      `${expanded[i]!.group.id}: 标注组沿墙中心离洞口中心 ${metrics.alongOffset}mm，超过 500mm`);
    // 净距对每一行都成立：南北向墙两行同轴居中、宽度不等，更宽的回填行不得贴墙
    // （2026-12-07 二次看图：主卧门回填行离墙只剩 7.5mm，而当时只量了成品门那一行）。
    nearEdges(expanded[i]!.group).forEach((edge, row) => {
      const spec = expanded[i]!.group.spec;
      const rowDistance = spec.axis === 'x' ? spec.outside[1] * (edge - spec.face[1]) : spec.outside[0] * (edge - spec.face[0]);
      assert.ok(rowDistance >= 120 - 1e-6, `${spec.id}: 第 ${row + 1} 行离墙完成面 ${rowDistance}mm，小于 120mm`);
    });
    if (Math.round(metrics.push) > 0 || Math.abs(metrics.shift) > 1e-6) {
      const lineHeight = 1.6 * expanded[i]!.group.height;
      const baseBoxes = expanded[i]!.group.boxes.map((box) => {
        if (expanded[i]!.group.spec.axis === 'x') {
          const dy = -expanded[i]!.group.spec.outside[1] * Math.round(metrics.push) * lineHeight;
          return { minX: box.minX - metrics.shift, minY: box.minY + dy, maxX: box.maxX - metrics.shift, maxY: box.maxY + dy };
        }
        const dx = -expanded[i]!.group.spec.outside[0] * Math.round(metrics.push) * lineHeight;
        return { minX: box.minX + dx, minY: box.minY - metrics.shift, maxX: box.maxX + dx, maxY: box.maxY - metrics.shift };
      });
      const baseExpanded = expandBox(unionBox(baseBoxes), expanded[i]!.group.height / 4);
      assert.ok(expanded.some((other) => other.group.id !== expanded[i]!.group.id && boxesOverlap(baseExpanded, other.box)),
        `${expanded[i]!.group.id}: 发生位移但原位文字盒不与任何其他组相交`);
    }
  }
  for (let i = 0; i < expanded.length; i += 1) {
    for (let j = i + 1; j < expanded.length; j += 1) {
      assert.equal(boxesOverlap(expanded[i]!.box, expanded[j]!.box), false,
        `${expanded[i]!.group.id} 与 ${expanded[j]!.group.id} 的标注组文字盒相交：${JSON.stringify([expanded[i]!.box, expanded[j]!.box])}`);
    }
  }
}

test('成品门施工图：毛坯墙线/封头/W 标签不变，六樘成品门与回填逐门钉值', () => {
  const { result, entities } = realDxf();
  assert.deepEqual(result.errors, []);
  assert.equal(result.stats[DXF_LAYERS.WALL[0]], 135) // 2026-12-24 存量钉修正：origin/master 实测同为135（140为过期钉，非本轮门改动引起）；+2：2026-12-19 A1 厨房北窗东移100西端留出墙段双面线，138→140; // +4：2026-12-06 两条量房返回墙各 2 条双面线；+5：2026-12-15 口袋门南挡板 kitchen_pocket_door_south_baffle（独立 wall_run）双面线 2 + 两端封头 2 + 文字 1；+15：2026-12-18 主卫包管带三条 wall_run（mbath_pipe_band_half/full/walnut_face）各双面线 2 + 两端封头 2 + 文字 1，123→138
  assert.equal(result.stats[DXF_LAYERS.WALL_SHEAR[0]], 122); // 2026-12-19 DXF 复核补书房西墙柱 w_mb_east_pier（剪力墙带实体填充 +8），114→122 // +6：w_mbath_east_return 剪力墙带实体填充
  assert.equal(result.stats[DXF_LAYERS.WALL_DEMO[0]], 15);
  assert.equal(result.stats[DXF_LAYERS.OPENING[0]], 60); // +5：厨房北墙落地玻璃洞口（2 封头 + 2 玻璃线 + W 标签）
  // 2026-12-09 合入客卫分支：客卫固定屏改三联动门后门层多 12 个实体（三扇 × 4），37→49。
  assert.equal(result.stats[DXF_LAYERS.DOOR[0]], 55, '2026-12-24 存量钉修正：origin/master 实测同为55（57为过期钉）；构成：既有推拉/口袋门 + 六扇成品门 + 客卫三联动门 12 + 主卫三七折叠分扇线 1');
  assert.equal(result.stats[DXF_LAYERS.WALL_INFILL[0]], 44, '2026-12-24：d_bnw/d_gbath 各 4 条侧边墙带线 + 4 条门头矩形线 + 2 条文字；d_mb/d_bese/d_study 侧边回填为零（切口占满毛坯宽）各 4 条门头矩形线 + 2 条文字；主卫同 4+2。合计 2×10+4×6=44');

  // 2026-12-14 主卫门扇高 2.1（只声明高、门宽待门厂）：仍按完成状态出图，标注写明 790×2100 与 300mm 门头；
  // 图中 790 是毛坯宽回落占位、不是门扇规格（2026-12-14 业主裁定，见 config/layout/model-geometry.yaml 的 d_mbath 门行注释）；
  // 毛坯 790 = 占位宽，无侧边回填，所以回填文字只有门头一段。
  assert.ok(textsOn(entities, DXF_LAYERS.DOOR[0]).includes('d_mbath 成品门 790×2100'), 'd_mbath 成品门文字');
  assert.ok(textsOn(entities, DXF_LAYERS.WALL_INFILL[0]).includes('门头回填 H300'), 'd_mbath 门头回填文字');
  assert.equal(result.stats[DXF_LAYERS.SKIRT[0]], 65, '踢脚线实体数：2026-12-19 补书房西墙柱涂装带拆分 +4（59→63），M4 盲审后柱东脸带再拆南北两段（南段带高止于上飘底）派生踢脚 +1 带 = +2 实体（线+标注），63→65；成品门缺口按完成切口位移');

  // d_bnw 宿主墙的毛坯缺口仍是 980mm：两条面线各自在 [4705.5,5685.5] 断开。
  const nwWallLines = linesOn(entities, DXF_LAYERS.WALL[0])
    .filter(([x1, y1, x2, y2]) => near(y1, y2) && (near(y1, -3950) || near(y1, -4155))
      && x1 >= 2775.5 - 0.001 && x2 <= 5750.4 + 0.001)
    .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  assert.deepEqual(nwWallLines, [
    [2775.5, -4155, 4705.5, -4155],
    [5685.5, -4155, 5750.4, -4155],
    [2775.5, -3950, 4705.5, -3950],
    [5685.5, -3950, 5750.4, -3950],
  ]);
  const nwCaps = linesOn(entities, DXF_LAYERS.OPENING[0]).filter(([x1, y1, x2, y2]) => near(x1, x2) && (near(x1, 4705.5) || near(x1, 5685.5)));
  assert.equal(nwCaps.length, 4);
  assert.ok(textsOn(entities, DXF_LAYERS.OPENING[0]).includes('d_bnw door W980 swing=inward hinge=end'));

  const layer = tableRecords(result.dxf, 'LAYER').find((record) => record['2'] === DXF_LAYERS.WALL_INFILL[0]);
  assert.equal(layer?.['62'], '30');
  assert.equal(layer?.['6'], 'DASHED');
  assert.ok(tableRecords(result.dxf, 'LTYPE').some((record) => record['2'] === 'DASHED'));
  const dxfAnnotationGroups: AnnotationGroup[] = [];

  for (const spec of finishedDoors) {
    assert.equal(spec.rough - spec.cut, spec.side, `${spec.id}: 侧边回填 = 毛坯宽 − 成品切口宽`);
    const arcs = entities.filter((entity) => entity.type === 'ARC' && entity['8'] === DXF_LAYERS.DOOR[0]
      && near(Number(entity['10']), spec.hinge[0]) && near(Number(entity['20']), spec.hinge[1]));
    assert.equal(arcs.length, 1, `${spec.id}: 开启弧`);
    assert.equal(Number(arcs[0]!['40']), spec.leaf, `${spec.id}: 开启弧半径 = 门扇宽`);
    // DXF 的 ARC 从 start_angle 逆时针扫到 end_angle：开启弧是 90°，顺时针开的门（东南次卧 / 客卫）
    // 必须对调起止角再写，否则 CAD 读成 270° 大弧（2026-12-07 看图验收发现，测试当时只数了弧的条数）。
    const arcStart = Number(arcs[0]!['50']);
    const arcEnd = Number(arcs[0]!['51']);
    const arcSweep = ((arcEnd - arcStart) % 360 + 360) % 360;
    assert.ok(arcSweep > 0 && arcSweep <= 180, `${spec.id}: 开启弧逆时针扫过 ${arcSweep}°，不得超过半圆（start ${arcStart} → end ${arcEnd}）`);
    const leafLines = linesOn(entities, DXF_LAYERS.DOOR[0]).filter(([x1, y1, x2, y2]) =>
      ((near(x1, spec.hinge[0]) && near(y1, spec.hinge[1])) || (near(x2, spec.hinge[0]) && near(y2, spec.hinge[1])))
      && near(Math.hypot(x2 - x1, y2 - y1), spec.leaf));
    assert.equal(leafLines.length, 1, `${spec.id}: 成品门扇线`);
    const caps = linesOn(entities, DXF_LAYERS.DOOR[0]).filter((line) => dxfFrameCapMatches(line, spec));
    assert.equal(caps.length, 4, `${spec.id}: 门框外沿两端各两条半线`);
    const doorTexts = textRecordsOn(entities, DXF_LAYERS.DOOR[0]);
    const infillTexts = textRecordsOn(entities, DXF_LAYERS.WALL_INFILL[0]);
    const line1 = `${spec.id} 成品门 ${spec.label}`;
    const line2 = spec.side > 0 ? `门头回填 H${spec.header}｜侧边回填 W${spec.side}` : `门头回填 H${spec.header}`; // 侧边回填为零只写门头段（同主卫口径）
    const doorText = doorTexts.find((text) => text.text === line1);
    const infillText = infillTexts.find((text) => text.text === line2);
    assert.ok(doorText, `${spec.id}: 成品门文字只出一行`);
    assert.ok(infillText, `${spec.id}: 回填文字合并为一行`);
    assert.equal(doorTexts.filter((text) => text.text === line1).length, 1);
    assert.equal(infillTexts.filter((text) => text.text === line2).length, 1);
    // 阅读顺序：成品门一行永远在上（图纸 y 大者为上）。墙北侧的标注朝上堆叠，靠墙的是回填行——
    // 2026-12-07 二次看图：书房门两行读法与其余四扇相反。
    assert.ok(doorText.y > infillText.y, `${spec.id}: 成品门一行应在回填一行之上（y ${doorText.y} vs ${infillText.y}）`);
    dxfAnnotationGroups.push({ id: spec.id, spec, boxes: [textBox(doorText), textBox(infillText)], height: doorText.h });

    const leaders = entities.filter((entity) => entity.type === 'LINE' && entity['8'] === DXF_LAYERS.WALL_INFILL[0]
      && entity['6'] === 'CONTINUOUS'
      && ((near(Number(entity['10']), spec.face[0]) && near(Number(entity['20']), spec.face[1]))
        || (near(Number(entity['11']), spec.face[0]) && near(Number(entity['21']), spec.face[1]))));
    assert.equal(leaders.length, 1, `${spec.id}: 一条引线指向门头回填长边 / 门框外沿中点`);
    const minX = Math.min(spec.sideRect[0], spec.headerRect[0]);
    const minY = Math.min(spec.sideRect[1], spec.headerRect[1]);
    const maxX = Math.max(spec.sideRect[0] + spec.sideRect[2], spec.headerRect[0] + spec.headerRect[2]);
    const maxY = Math.max(spec.sideRect[1] + spec.sideRect[3], spec.headerRect[1] + spec.headerRect[3]);
    const infillLines = linesOn(entities, DXF_LAYERS.WALL_INFILL[0]).filter(([x1, y1, x2, y2]) =>
      [x1, x2].every((x) => x >= minX - 0.001 && x <= maxX + 0.001)
      && [y1, y2].every((y) => y >= minY - 0.001 && y <= maxY + 0.001));
    assert.equal(infillLines.length, spec.side > 0 ? 8 : 4, `${spec.id}: ${spec.side > 0 ? '侧边墙带 4 线 + 门头虚线矩形 4 线' : '侧边回填为零，只剩门头虚线矩形 4 线'}`);
  }

  assert.equal(entities.filter((entity) => entity.type === 'LINE' && entity['8'] === DXF_LAYERS.WALL_INFILL[0] && entity['6'] === 'CONTINUOUS').length, 6, '六扇门各一条引线（2026-12-14 主卫进入完成态门分支）');
  assertAnnotationGroupsDoNotOverlap(dxfAnnotationGroups);

  const legend = textsOn(entities, DXF_LAYERS.D_LEGEND[0]);
  assert.equal(legend.filter((text) => text.includes('门洞回填（虚线）')).length, 1);
  assert.ok(legend.some((text) => text.includes('门洞回填（虚线）') && text.includes('色号30') && text.includes('虚线')));
  assert.equal(result.stats[DXF_LAYERS.D_LEGEND[0]], 59, '旧 49 + 回填图例样线/文字 2 + 热水器 gas/flue 两专业各 2 行（样线+文字）4');
});

test('成品门 DXF：未声明成品门字段不扩层；踢脚按成品切口断开且回填段连续；ascii 保留英文退路', () => {
  const wall: Extract<SceneElement, { type: 'wall' }> = {
    type: 'wall', id: 'w', x1: 0, z1: 0, x2: 4, z2: 0, thickness: 0.12, line_datum: 'centerline',
    openings: [{ id: 'd', type: 'door', x: 2, z: 0, width: 0.9, height: 2.1, swing: 'inward', hinge: 'start', door_leaf_width: 0.8, door_leaf_height: 2.0 }],
  };
  const input: ProjectDxfInput = {
    house: {
      rooms: [], furnishings: {}, electrical: [], ceilingZones: [],
      sceneElements: [wall, { type: 'skirting_region', id: 'sk', wall: 'w', room: 'r', along: [0, 4], height: 0.1 }],
    },
  };
  const result = buildProjectDxf(input);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(linesOn(parseEntities(result.dxf), DXF_LAYERS.SKIRT[0]), [[0, 0, 1550, 0], [2400, 0, 4000, 0]], '成品切口 [1550,2400] 断开，侧边回填 [2400,2450] 连续');

  const plain = buildProjectDxf({
    house: {
      ...input.house,
      sceneElements: [{ ...wall, openings: [{ id: 'd_plain', type: 'door', x: 2, z: 0, width: 0.9, height: 2.1, swing: 'inward', hinge: 'start' }] }],
    },
  });
  assert.equal(plain.stats[DXF_LAYERS.DOOR[0]], undefined);
  assert.equal(plain.stats[DXF_LAYERS.WALL_INFILL[0]], undefined);

  const ascii = buildProjectDxf({ ...input, labels: 'ascii' });
  const asciiTexts = parseEntities(ascii.dxf).filter((entity) => entity.type === 'TEXT').map((entity) => entity['1'] ?? '');
  assert.ok(asciiTexts.every((text) => /^[\x20-\x7E]*$/.test(text)));
  assert.ok(asciiTexts.includes('d FINISHED DOOR 800x2000'));
  assert.ok(asciiTexts.includes('HEADER INFILL H50|SIDE INFILL W50'));
  assert.ok(asciiTexts.some((text) => text.includes('DOOR OPENING INFILL (dashed)')));
});

test('带尺寸平面图：零长度墙仍报错；整段被洞口占满只 warning 且洞口符号照画', () => {
  const zero = buildFloorPlan({
    walls: [{ id: 'w_zero', x1: 0, z1: 0, x2: 0, z2: 0, thickness: 0.12, line_datum: 'centerline' }],
    sceneElements: [], rooms: [],
  });
  assert.ok(zero.errors.some((error) => error.includes('w_zero') && error.includes('零长度')));

  const full = buildFloorPlan({
    walls: [{
      id: 'w_kit_balc_door', x1: 7.4, z1: 0, x2: 7.4, z2: 0.82, thickness: 0.215, line_datum: 'centerline',
      openings: [{ id: 'd_kit_balc', type: 'door', x: 7.4, z: 0.41, width: 0.82, height: 2.0, swing: 'outward', hinge: 'start' }],
    }],
    sceneElements: [], rooms: [],
  });
  assert.deepEqual(full.errors, []);
  assert.ok(full.warnings.some((warning) => warning.includes('w_kit_balc_door') && warning.includes('d_kit_balc') && warning.includes('完全占用')));
  assert.ok(full.primitives.some((primitive) => primitive.kind === 'arc' && primitive.layer === 'door'));
});

test('带尺寸平面图：真实配置 errors 为空，尺寸链保持毛坯钉值，六樘门框/回填逐门钉值', () => {
  const result = realPlan();
  assert.deepEqual(result.errors, []);
  assert.ok(result.warnings.some((warning) => warning.includes('w_kit_balc_door') && warning.includes('d_kit_balc')));
  assert.equal(result.primitives.filter((primitive) => primitive.layer === 'wall-infill').length, 20, '2026-12-24：d_bnw/d_gbath 各 2 矩形 + 1 合并文字 + 1 引线；d_mb/d_bese/d_study/主卫侧边回填为零各 1 门头矩形 + 1 合并文字 + 1 引线。合计 2×4+4×3=20');
  assert.equal(result.primitives.filter((primitive) => primitive.layer === 'door').length, 35, '旧 16 + 六扇门框外沿 12（2026-12-14 主卫进入完成态门分支）+ 六扇成品门文字 6 + 主卫三七折叠分扇线 1（2026-12-17）');

  // 2026-12-24 存量钉修正（origin/master 实测同值）：口袋门南挡板已随2026-12-23口袋门下线删除，x链8117切点消失、966+1306并回2272；主卫包管带切点不再进y链、555+450+475并回708+772（总长不变）。以下为旧沿革：
  // 2026-12-15 口袋门南挡板 kitchen_pocket_door_south_baffle（wall_run，points x 7.4805→8.11675、z 1.6）按声明端点进入切点：
  //   x 链端点 8117 留下，原 2272（7151→9423）拆为 966（7151→8117）+ 1306（8117→9423）；西端 7481 距 7151 仅 330 < DIM_MIN_SEGMENT 400 被并入，总和不变；
  //   y 链端点 -1600 留下，原 708+772（-2155→-675）拆为 555（-2155→-1600）+ 925（-1600→-675），总和不变。
  // 2026-12-20 实测A=1.40/B=0.265：主卫包管带三条 wall_run（mbath_pipe_band_half/full
  //   中线x2.5180、z0.01/0.65/1.15（总宽1.14对账北端z0.01）；walnut_face x2.3855→2.6505、z1.145）以声明端点进入切点，
  //   非马桶/台盆柜（家具不进切点）：x链该段改切为790/436/1879（与旧771/720/1614同段
  //   总和3105不变）、y链改切为450/475/665/400/425（北端z0.01切点入链，
  //   与旧550/400/650/815同段总和2415不变），
  //   两链总长16580/11305不变。2026-12-18旧端点（中线x2.2905、z1.05、饰面x1.9305）作废。
  // 2026-12-19 DXF 复核补书房西墙柱 w_mb_east_pier（z[8.135,8.645]）：柱南脸端点 y=-8645（z=8.645）
  //   进入 y 链切点，原 860（-9075→-8215，z9.075→8.215 台阶顶点）拆为 430（-9075→-8645）+430（-8645→-8215）；
  //   柱北脸 y=-8135 距 -8215 仅 80 < DIM_MIN_SEGMENT 400 被并入，总和不变。
  assert.deepEqual(result.dimensions.map((chain) => ({ axis: chain.axis, at: chain.at, total: chain.total, labels: chain.segments.map((segment) => segment.label) })), [
    { axis: 'x', at: 2105, total: 16580, labels: [699, 470, 790, 436, 1879, 441, 980, 474, 520, 471, 2272, 653, 910, 525, 1249, 610, 554, 1402, 648, 597] },
    { axis: 'x', at: -10400, total: 16580, labels: [699, 470, 790, 436, 1879, 441, 980, 474, 520, 471, 2272, 653, 910, 525, 1249, 610, 554, 1402, 648, 597] },
    { axis: 'y', at: -609.371, total: 11305, labels: [725, 430, 430, 2705, 1080, 1775, 500, 708, 772, 665, 400, 425, 690] },
    { axis: 'y', at: 17170.5, total: 11305, labels: [725, 430, 430, 2705, 1080, 1775, 500, 708, 772, 665, 400, 425, 690] },
    { axis: 'x', at: 2705, total: 16580, labels: [16580] },
    { axis: 'x', at: -11000, total: 16580, labels: [16580] },
    { axis: 'y', at: -1209.371, total: 11305, labels: [11305] },
    { axis: 'y', at: 17770.5, total: 11305, labels: [11305] },
  ]);

  const rects = result.primitives.filter((primitive): primitive is PlanRect => primitive.kind === 'rect' && primitive.layer === 'wall-infill');
  const infillTexts = result.primitives.filter((primitive): primitive is PlanText => primitive.kind === 'text' && primitive.layer === 'wall-infill');
  const doorTexts = result.primitives.filter((primitive): primitive is PlanText => primitive.kind === 'text' && primitive.layer === 'door');
  const doorLines = result.primitives.filter((primitive): primitive is PlanLine => primitive.kind === 'line' && primitive.layer === 'door');
  const infillLeaders = result.primitives.filter((primitive): primitive is PlanLine => primitive.kind === 'line' && primitive.layer === 'wall-infill');
  const planAnnotationGroups: AnnotationGroup[] = [];
  for (const spec of finishedDoors) {
    assert.equal(doorLines.filter((line) => planFrameMatches(line, spec)).length, 2, `${spec.id}: 门框外沿两条跨墙厚短线`);
    if (spec.side > 0) assert.ok(rects.some((rect) => rectMatches(rect, spec.sideRect)), `${spec.id}: 侧边回填矩形`);
    assert.ok(rects.some((rect) => rectMatches(rect, spec.headerRect)), `${spec.id}: 门头回填矩形`);
    const line1 = `${spec.id} 成品门 ${spec.label}`;
    const line2 = spec.side > 0 ? `门头回填 H${spec.header}｜侧边回填 W${spec.side}` : `门头回填 H${spec.header}`; // 侧边回填为零只写门头段（同主卫口径）
    const doorText = doorTexts.find((text) => text.text === line1);
    const infillText = infillTexts.find((text) => text.text === line2);
    assert.ok(doorText, `${spec.id}: 平面图必须有成品门文字`);
    assert.ok(infillText, `${spec.id}: 回填文字合并为一行`);
    assert.equal(doorTexts.filter((text) => text.text === line1).length, 1);
    assert.equal(infillTexts.filter((text) => text.text === line2).length, 1);
    assert.ok(doorText.y > infillText.y, `${spec.id}: 成品门一行应在回填一行之上（y ${doorText.y} vs ${infillText.y}）`);
    planAnnotationGroups.push({ id: spec.id, spec, boxes: [textBox(doorText), textBox(infillText)], height: doorText.size });
    const leaders = infillLeaders.filter((line) =>
      ((near(line.x1, spec.face[0]) && near(line.y1, spec.face[1])) || (near(line.x2, spec.face[0]) && near(line.y2, spec.face[1]))));
    assert.equal(leaders.length, 1, `${spec.id}: 一条引线指向门头回填长边 / 门框外沿中点`);
  }
  assert.equal(infillLeaders.length, 6, '六扇门各一条引线（2026-12-14 主卫进入完成态门分支）');
  assertAnnotationGroupsDoNotOverlap(planAnnotationGroups);

  const svg = toSvg(result);
  for (const spec of finishedDoors) assert.ok(svg.includes(`${spec.id} 成品门 ${spec.label}`), `${spec.id}: SVG 含成品门文字`);
  assert.ok(svg.includes('id="layer-wall-infill"'));
  // 回填矩形必须真的写进 SVG：此前 rect 只在有 fill 的图层出图，wall-infill 没有 fill，
  // 整层只剩文字、图上看不到虚线矩形（2026-12-07 看图验收发现；原断言只查了图层组存在）。
  const infillGroup = /<g id="layer-wall-infill"[^>]*>([\s\S]*?)<\/g>/.exec(svg)?.[1] ?? '';
  assert.equal((infillGroup.match(/<rect [^>]*stroke-dasharray="120,80"/g) ?? []).length, 8, '2026-12-24：d_bnw/d_gbath 各侧边+门头两矩形，d_mb/d_bese/d_study/主卫侧边回填为零各仅门头矩形，合计8，虚线轮廓');
  // 引线必须是实线：图层虚线会把 120..300mm 的引线断成一两段，图上像文字前多出一道短横、连不到门洞
  // （2026-12-07 二次看图；DXF 里同一条线是显式 CONTINUOUS）。
  const infillLineTags = infillGroup.match(/<line [^>]*\/>/g) ?? [];
  assert.equal(infillLineTags.filter((tag) => !tag.includes('stroke-dasharray')).length, 6, '六条引线均按实线出图');
  assert.equal(infillLineTags.filter((tag) => tag.includes('stroke-dasharray')).length, 2, '回填图层上除引线外只有图例的两段虚线样线');
  assert.ok(svg.includes('stroke="#e67e22"'));
  assert.ok(svg.includes('stroke-dasharray="120,80"'));
  assert.ok(svg.includes('门洞回填（虚线）'), '图例新增回填一行');
});
