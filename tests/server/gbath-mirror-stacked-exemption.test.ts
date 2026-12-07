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

test('客卫稳定 id 的镜柜—马桶叠放仍豁免', () => {
  const result = runVerifier(ROOT);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /gbath\.toilet.*overlaps|overlaps.*gbath\.toilet/);
});

test('主卫同 type 组合不继承客卫叠放豁免，重叠必须报错', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'gbath-mirror-stack-'));
  try {
    cpSync(join(ROOT, 'config'), join(workspace, 'config'), { recursive: true });
    const housePath = join(workspace, 'config', 'house.yaml');
    const before = readFileSync(housePath, 'utf8');
    const after = before.replace(
      'along: 2.07, wall_clearance: 0.0, width: 1.5, depth: 0.16',
      'along: 0.75, wall_clearance: 0.0, width: 1.5, depth: 0.16',
    );
    assert.notEqual(after, before, '必须能把主卫镜柜移到与马桶重叠的位置');
    writeFileSync(housePath, after, 'utf8');

    const result = runVerifier(workspace);
    assert.notEqual(result.status, 0, '主卫镜柜—马桶重叠不得被客卫稳定 id 豁免');
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /master_bath\/mirror_cabinet_gbath\[\d+\]: overlaps master_bath\/toilet\[\d+\]/,
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
