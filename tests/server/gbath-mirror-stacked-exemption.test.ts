import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { load as loadYaml } from 'js-yaml';
import * as THREE from 'three';
import { buildFixture } from '../../shared/render/FixtureFactory.js';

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

test('主卫镜柜组合不继承客卫叠放豁免，重叠必须报错', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'gbath-mirror-stack-'));
  try {
    cpSync(join(ROOT, 'config'), join(workspace, 'config'), { recursive: true });
    const housePath = join(workspace, 'config', 'house.yaml');
    const before = readFileSync(housePath, 'utf8');
    // 2026-12-20 实测A/B修正+整组北端20mm影缝后马桶东移贴新包管西面、镜柜z[1.17,2.55]，
    // 镜柜沿东墙北移已不与马桶平面重叠；探针同时把马桶东移到镜柜正下方，
    // 构造同客卫的镜柜—马桶叠放。
    const after = before.replace(
      'along: 2.13, wall_clearance: 0.0, width: 1.38, depth: 0.14',
      'along: 0.75, wall_clearance: 0.0, width: 1.38, depth: 0.14',
    ).replace(
      'id: mbath.toilet, support: { kind: floor }, x: 2.0405',
      'id: mbath.toilet, support: { kind: floor }, x: 2.33',
    );
    assert.notEqual(after, before, '必须能把主卫镜柜移到与马桶重叠的位置');
    writeFileSync(housePath, after, 'utf8');

    const result = runVerifier(workspace);
    assert.notEqual(result.status, 0, '主卫镜柜—马桶重叠不得被客卫稳定 id 豁免');
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /master_bath\/mbath_mirror_wall\[\d+\]: overlaps master_bath\/toilet\[\d+\]/,
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

// 2026-12-20 穿模回归：马桶配方包络非对称（局部 z[-0.325,0.225]，水箱后缘 -0.325），
// rotation 270 后东缘 = 中心 x+0.325；原中心 x=1.6055 时东缘 1.9305 与旧包管带
// mbath_pipe_band_half 西面完全共面、零间隙。verifier 按 FURNITURE_DIMS depth=0.6
// 对称包络算东缘，假报 25mm 间隙未拦——故本断言按配方实算包络 + 包管带声明派生西面，
// 只断言间隙规则（≥10mm 安装间隙），不钉死坐标/计数；2026-12-20 B=0.265实测后
// 包管西面x2.3855、马桶中心x2.0405，间隙20mm，本断言自动跟随。
test('主卫马桶水箱后缘与包管带西面间隙 ≥10mm（配方实算包络）', () => {
  const house = loadYaml(readFileSync(join(ROOT, 'config', 'house.yaml'), 'utf8')) as {
    furnishings: { master_bath: Array<{ id?: string; x?: number; rotation?: number }> };
  };
  const toilet = house.furnishings.master_bath.find((item) => item.id === 'mbath.toilet');
  assert.ok(toilet && typeof toilet.x === 'number', 'mbath.toilet 必须声明绝对 x');
  assert.equal(toilet.rotation, 270, '本断言的东缘换算以 rotation 270（水箱朝东）为前提');

  const openings = loadYaml(
    readFileSync(join(ROOT, 'config', 'model', 'envelope', 'openings.yaml'), 'utf8'),
  ) as {
    elements: Array<{
      id?: string;
      thickness?: number;
      line_datum?: string;
      points?: Array<{ x: number; z: number }>;
    }>;
  };
  const band = openings.elements.find((element) => element.id === 'mbath_pipe_band_half');
  assert.ok(band && typeof band.thickness === 'number' && band.points?.length, 'mbath_pipe_band_half 必须声明 thickness 与 points');
  assert.equal(band.line_datum, 'centerline', '包管带西面换算以 centerline datum 为前提');
  const centerlineX = band.points[0].x;
  assert.ok(band.points.every((point) => point.x === centerlineX), '包管带须为南北向直段（各点 x 一致）');
  const bandWestFace = centerlineX - band.thickness / 2;

  const fixture = buildFixture('toilet');
  assert.ok(fixture, 'toilet 配方必须可建');
  const recipeBox = new THREE.Box3().setFromObject(fixture);
  // rotation 270：局部 -z（水箱后缘）转到世界 +x，东缘 = 中心 x - 局部 min.z。
  const tankEastEdge = toilet.x - recipeBox.min.z;
  const gap = bandWestFace - tankEastEdge;
  assert.ok(
    gap >= 0.01,
    `水箱后缘 x=${tankEastEdge.toFixed(4)} 与包管带西面 x=${bandWestFace.toFixed(4)} 间隙 ${(gap * 1000).toFixed(1)}mm < 10mm（共面/穿模）`,
  );
});
