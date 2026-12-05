import assert from 'node:assert/strict';
import test from 'node:test';
import { DxfWriter } from '../../shared/dxf/dxf-writer.js';

/** 最小 DXF 对解析器：文本 → 组码对数组 → 实体序列（只取 ENTITIES 段）。 */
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

function sectionNames(dxf: string): string[] {
  const lines = dxf.split('\n').map((line) => line.trim());
  const names: string[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (lines[i] === '0' && lines[i + 1] === 'SECTION' && i + 3 < lines.length && lines[i + 2] === '2') {
      names.push(lines[i + 3]);
    }
  }
  return names;
}

test('DxfWriter: 空图输出合法骨架（HEADER/TABLES/ENTITIES + EOF）', () => {
  const dxf = new DxfWriter().toString();
  assert.deepEqual(sectionNames(dxf), ['HEADER', 'TABLES', 'ENTITIES']);
  // 2026-11-30（DXF 审计 P8）：R12（AC1009）→ R2007（AC1021）。R2007 起 DXF 规范上即 UTF-8，
  // $DWGCODEPAGE 置 ANSI_1252 占位——字节与声明一致，ezdxf.readfile 不传 encoding 中文即正确。
  assert.match(dxf, /\$ACADVER\n1\nAC1021\n/);
  assert.match(dxf, /\$DWGCODEPAGE\n3\nANSI_1252\n/);
  assert.match(dxf, /0\nEOF\n?$/);
});

test('DxfWriter: LINE/CIRCLE/TEXT 组码正确且引用图层', () => {
  const writer = new DxfWriter();
  writer.addLayer('A-WALL', 7);
  writer.addLine('A-WALL', 0, 0, 1000, 2000);
  writer.addCircle('A-WALL', 500, -500, 100);
  writer.addText('A-WALL', 0, 0, 100, '主卧');
  const entities = parseEntities(writer.toString());
  assert.equal(entities.length, 3);
  const line = entities[0];
  assert.equal(line['8'], 'A-WALL');
  assert.equal(line['10'], '0.0000');
  assert.equal(line['20'], '0.0000');
  assert.equal(line['11'], '1000.0000');
  assert.equal(line['21'], '2000.0000');
  const circle = entities[1];
  assert.equal(circle['40'], '100.0000');
  const text = entities[2];
  assert.equal(text['1'], '主卧');
  assert.equal(text['40'], '100.0000');
});

test('DxfWriter: 闭合折线补首尾闭合段；开放折线不补', () => {
  const closed = new DxfWriter();
  closed.addPolyline('X', [[0, 0], [100, 0], [100, 100]], true);
  const open = new DxfWriter();
  open.addPolyline('X', [[0, 0], [100, 0], [100, 100]], false);
  const closedEntities = parseEntities(closed.toString());
  const openEntities = parseEntities(open.toString());
  assert.equal(closedEntities.length, 3);
  assert.equal(openEntities.length, 2);
});

test('DxfWriter: 非 ASCII 图层名拒绝（R12 编码安全）', () => {
  const writer = new DxfWriter();
  assert.throws(() => writer.addLayer('墙体'), /ASCII/);
  assert.throws(() => writer.addLine('图层', 0, 0, 1, 1), /ASCII/);
});

test('DxfWriter: TEXT/ARC 计入 EXTMIN/EXTMAX 包围盒（codex 十二审 minor）', () => {
  const writer = new DxfWriter();
  writer.addText('X', 0, 2500, 100, 'NOTE'); // 图外说明
  writer.addArc('X', 500, -500, 300, 0, 90);
  const dxf = writer.toString();
  // EXTMAX.y 至少覆盖文字上沿 2600 与弧上沿 -200；EXTMIN 覆盖弧下沿 -800
  const maxY = Number(dxf.match(/\$EXTMAX\n10\n[-\d.]+\n20\n(-?[\d.]+)/)?.[1]);
  const minY = Number(dxf.match(/\$EXTMIN\n10\n[-\d.]+\n20\n(-?[\d.]+)/)?.[1]);
  assert.ok(maxY >= 2600, `EXTMAX.y=${maxY} should cover text top 2600`);
  assert.ok(minY <= -800, `EXTMIN.y=${minY} should cover arc bottom -800`);
});

test('DxfWriter: 实体引用未注册图层时自动补图层表；layerStats 计数正确', () => {
  const writer = new DxfWriter();
  writer.addLine('AUTO', 0, 0, 1, 1);
  writer.addLine('AUTO', 1, 1, 2, 2);
  writer.addCircle('AUTO', 5, 5, 1);
  const dxf = writer.toString();
  assert.match(dxf, /2\nAUTO\n/); // LAYER 表里有 AUTO
  assert.deepEqual(writer.layerStats(), { AUTO: 3 });
});

test('DxfWriter: EXTMIN/EXTMAX 随实体包围盒扩展（含 100mm 余量）', () => {
  const writer = new DxfWriter();
  writer.addLine('X', 1000, -2000, 3000, -4000);
  const dxf = writer.toString();
  assert.match(dxf, /9\n\$EXTMIN\n10\n900\.0000\n20\n-4100\.0000/);
  assert.match(dxf, /9\n\$EXTMAX\n10\n3100\.0000\n20\n-1900\.0000/);
});

// --- 2026-11-30 DXF 可读性修复（dxf-writer 层）---

test('DxfWriter: 零长度 LINE 一律拒写（addLine 返回 false，实体数不增）', () => {
  const writer = new DxfWriter();
  assert.equal(writer.addLine('X', 100, 100, 100, 100), false);
  assert.equal(writer.addLine('X', 0, 0, 1e-5, -1e-5), false, '亚 1e-4mm 的浮点末位重合同样拒写');
  assert.equal(writer.addLine('X', 0, 0, 1, 1), true);
  writer.addPolyline('X', [[0, 0], [500, 0], [500, 0], [500, 500]], false);
  const lines = parseEntities(writer.toString()).filter((e) => e.type === 'LINE');
  assert.equal(lines.length, 3, '折线里的零长度段被跳过');
});

test('DxfWriter: 图层可带线型 / 线宽；LTYPE 表真实定义 DASHED（一正一负两个元素）', () => {
  const writer = new DxfWriter();
  writer.addLayer('A-WALL-DEMO', 1, { linetype: 'DASHED' });
  writer.addLayer('A-WALL-SHEAR', 7, { lineweight: 60 });
  writer.addLine('A-WALL-DEMO', 0, 0, 100, 0);
  const dxf = writer.toString();
  assert.match(dxf, /0\nLTYPE\n5\n[0-9A-F]+\n100\nAcDbSymbolTableRecord\n100\nAcDbLinetypeTableRecord\n2\nDASHED\n70\n0\n3\n[^\n]+\n72\n65\n73\n2\n40\n45\.0000\n49\n30\.0000\n49\n-15\.0000\n/);
  assert.match(dxf, /2\nA-WALL-DEMO\n70\n0\n62\n1\n6\nDASHED\n370\n-3\n/);
  assert.match(dxf, /2\nA-WALL-SHEAR\n70\n0\n62\n7\n6\nCONTINUOUS\n370\n60\n/);
  // 再次 addLayer 同名不带选项：不得抹掉已声明的线型
  writer.addLayer('A-WALL-DEMO', 1);
  assert.match(writer.toString(), /2\nA-WALL-DEMO\n70\n0\n62\n1\n6\nDASHED\n/);
});

test('DxfWriter: LINE 实体级颜色 / 线型覆盖（图例样线用）；SOLID 三角顶点序 1,2,4,3', () => {
  const writer = new DxfWriter();
  writer.addLine('D-LEGEND', 0, 0, 600, 0, { color: 4, linetype: 'DASHED' });
  writer.addTriangle('D-LEGEND', 0, 0, 100, 0, 50, 60);
  const entities = parseEntities(writer.toString());
  assert.equal(entities[0]['62'], '4');
  assert.equal(entities[0]['6'], 'DASHED');
  const solid = entities[1];
  assert.equal(solid.type, 'SOLID');
  assert.deepEqual([solid['10'], solid['20'], solid['11'], solid['21'], solid['13'], solid['23'], solid['12'], solid['22']],
    ['0.0000', '0.0000', '100.0000', '0.0000', '50.0000', '60.0000', '50.0000', '60.0000']);
});

test('DxfWriter: 实体带句柄与 AcDb 子类标记（R2007 结构），句柄互不相同', () => {
  const writer = new DxfWriter();
  writer.addLine('X', 0, 0, 1, 1);
  writer.addCircle('X', 0, 0, 1);
  writer.addText('X', 0, 0, 1, 'a');
  const dxf = writer.toString();
  const handles = [...dxf.matchAll(/^5\n([0-9A-F]+)$/gm)].map((m) => m[1]);
  assert.ok(handles.length >= 5, `LTYPE/LAYER 表头 + 3 实体至少 5 个句柄：${handles.length}`);
  assert.equal(new Set(handles).size, handles.length, '句柄须唯一');
  assert.match(dxf, /0\nLINE\n5\n[0-9A-F]+\n100\nAcDbEntity\n8\nX\n100\nAcDbLINE\n/);
});

test('DxfWriter: 中文 TEXT 以 UTF-8 写出且不声明 GBK 代码页', () => {
  const writer = new DxfWriter();
  writer.addText('X', 0, 0, 100, '候选');
  const buf = Buffer.from(writer.toString(), 'utf8');
  assert.ok(buf.includes(Buffer.from('候选', 'utf8')), '字节须是 UTF-8');
  assert.ok(!buf.includes(Buffer.from([0xba, 0xf2, 0xd1, 0xa1])), '不得是 GBK 字节');
  assert.ok(!writer.toString().includes('ANSI_936'));
});
