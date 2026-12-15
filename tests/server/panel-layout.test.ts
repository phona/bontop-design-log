import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildPanelLayoutText } from '../../scripts/docs/generate-panel-layout.js';

// 2026-12-15 落盘时确定：面板排版图 docs/panel-layout.md 必须与生成器现算输出逐字节一致
// （过期即失败；先跑 node --import tsx scripts/docs/generate-panel-layout.ts 重生成，不手改文档）。
test('docs/panel-layout.md 与生成器现算输出逐字节一致', () => {
  const generated = buildPanelLayoutText();
  const onDisk = readFileSync('docs/panel-layout.md', 'utf8');
  assert.equal(generated, onDisk, 'docs/panel-layout.md 已过期：先跑 node --import tsx scripts/docs/generate-panel-layout.ts 重生成');
});
