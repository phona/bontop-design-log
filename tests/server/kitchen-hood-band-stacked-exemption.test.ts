import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();

function runVerifier(cwd: string) {
  return spawnSync(
    process.execPath,
    [`${ROOT}/node_modules/tsx/dist/cli.mjs`, `${ROOT}/scripts/verify/placement/verify-furniture-placement.ts`],
    { cwd, encoding: 'utf8' },
  );
}

test('烟机吊柜带 kitchen.cabinet_hood_band 与下方柜/灶/烟机的竖向分层仍豁免', () => {
  const result = runVerifier(ROOT);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /kitchen\.cabinet_hood_band.*overlaps|overlaps.*kitchen\.cabinet_hood_band/);
});

test('家具承托 cabinet_base 改用其它 id 不继承烟机吊柜带豁免，重叠必须报错', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'kitchen-hood-band-id-'));
  try {
    cpSync(join(ROOT, 'config'), join(workspace, 'config'), { recursive: true });
    const housePath = join(workspace, 'config', 'house.yaml');
    const before = readFileSync(housePath, 'utf8');
    const after = before.replace('id: kitchen.cabinet_hood_band', 'id: kitchen.hood_band_probe');
    assert.notEqual(after, before, '必须能把吊柜带 id 改成未登记的探针名');
    writeFileSync(housePath, after, 'utf8');

    const result = runVerifier(workspace);
    assert.notEqual(result.status, 0, '其它家具承托 cabinet_base 不得继承烟机吊柜带竖向分层豁免');
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /kitchen\/cabinet_base\[\d+\]: overlaps kitchen\/(?:range_hood|gas_stove|kitchen_cabinet_run)/,
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('烟机吊柜带底低于下方件顶时不豁免重叠', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'kitchen-hood-band-low-'));
  try {
    cpSync(join(ROOT, 'config'), join(workspace, 'config'), { recursive: true });
    const housePath = join(workspace, 'config', 'house.yaml');
    const before = readFileSync(housePath, 'utf8');
    const after = before.replace(
      'support: { kind: furniture, host: kitchen.range_hood, surface_from: host_top }',
      'support: { kind: furniture, host: kitchen.range_hood, surface: 0.5 }',
    );
    assert.notEqual(after, before, '必须能把吊柜带底改为 0.5m 的同高重叠探针');
    writeFileSync(housePath, after, 'utf8');

    const result = runVerifier(workspace);
    assert.notEqual(result.status, 0, '吊柜带底 0.5m 与下方件同高重叠不得豁免');
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /kitchen\/cabinet_base\[\d+\]: overlaps kitchen\/(?:range_hood|gas_stove|kitchen_cabinet_run)/,
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
