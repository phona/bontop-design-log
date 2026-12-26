import { readFileSync } from 'node:fs';
import * as yaml from 'js-yaml';
import { resolveLayout } from '../../../server/layout-resolver.js';
import { buildMepBaySillCollisionVolumes, buildMepFurnitureCollisionVolumes } from '../../../server/mep-lint-context.js';
import { parseOverlayFiles, mergeSceneElements } from '../../../server/overlay-merge.js';
import { resolvePlumbingHeightResolution } from '../../../shared/plumbing-height.js';
import { FLOOR_Y } from '../../../shared/render/SceneBuilder.js';
import { suppressedWallIds } from '../../../shared/suppression.js';
import { endpointSourcesFromFacts, parseMepCoordination, validateMepCoordination } from '../../../shared/mep-hvac-coordination-schema.js';
import { lintLevel, lintMepCoordination, MEP_LINT_CATEGORIES, type MepLintResult } from '../../../shared/mep-hvac-lint.js';
import { appendUnadjudicatedWarningFindings, parseMepWarningAdjudication } from '../../../shared/mep-warning-adjudication.js';
import { parseCeilingZones, parseElectricalPoints, parsePlumbingPoints } from '../../../shared/project-render-facts-schema.js';
import { buildPlacementIndexes } from '../../../shared/placement-indexes.js';
import type { FurnishingsYaml, ProjectRenderFacts } from '../../../shared/types.js';

function load<T>(path: string): T { return yaml.load(readFileSync(path, 'utf8')) as T; }

export function runMepLint(): MepLintResult {
  const electrical = parseElectricalPoints(readFileSync('config/electrical.yaml', 'utf8'));
  const plumbing = parsePlumbingPoints(readFileSync('config/plumbing.yaml', 'utf8'));
  const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')); // 物化入口：舱内机 x/z 由 bay 派生，裸读 yaml 会让 indoor_* anchor 解析失败
  const hvac = load<ProjectRenderFacts['hvac']>('config/hvac.yaml');
  const config = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const geometry = load('config/layout/model-geometry.yaml');
  const overlay = parseOverlayFiles();
  const plan = hvac.plans[0];
  const layout = resolveLayout(geometry as Parameters<typeof resolveLayout>[0]);
  const house = load<{ furnishings?: FurnishingsYaml }>('config/house.yaml');
  // 点位宿主墙索引（issue #98 S1）+ mount 家具宿主索引（issue #98 S2）：路线端点与 DXF/3D
  // 共用 buildPlacementIndexes 单一产地（家具由共享解算一次解出，不再直读手写 x/z）。
  const lintIndexes = buildPlacementIndexes({ geometry: { walls: layout.walls }, furnishings: house.furnishings ?? {}, anchors: { rooms: new Map(layout.rooms.map((room) => [room.id, room])) } });
  const plumbingHeights = resolvePlumbingHeightResolution({
    elements: mergeSceneElements(layout.walls, overlay),
    walls: layout.walls,
    rooms: layout.rooms,
    dryFloorY: FLOOR_Y,
    plumbing,
  });
  const sources = endpointSourcesFromFacts(
    { electrical, plumbing, ceiling, hvac },
    lintIndexes.pointWalls,
    lintIndexes.mountHosts,
    plumbingHeights.heights,
  );
  // Keep the cross-file coordination contract on the same verify:mep gate as
  // geometry lint.  Lint is intentionally permissive for inferred/pending
  // routes, while this validator rejects broken references and contradictory
  // source/status declarations before any findings are emitted.
  validateMepCoordination(config, sources);
  // suppress 改判（2026-11-07 issue #98 第三阶段 S3）：读墙条目自身的 suppressed 属性，
  // 唯一权威实现 shared/suppression.ts（原 overlay.suppress 顶层清单已删）。
  const suppressedWallIdList = suppressedWallIds(layout.walls);
  return lintMepCoordination(config, sources, {
    layout,
    ceiling,
    furnishings: house.furnishings ?? {},
    baySills: buildMepBaySillCollisionVolumes(layout, overlay),
    furnitureVolumes: buildMepFurnitureCollisionVolumes(),
    suppressedWallIds: suppressedWallIdList,
    referenceConstraints: plan?.diagram.reference_constraints,
  });
}

const jsonOutput = process.argv.includes('--json');
/** (e) 分桶汇总行：按桶给 count + 类别明细，末尾输出（JSON 模式只走 result.categories 字段，保持 stdout 纯净）。 */
const CATEGORY_LABELS: Record<string, string> = {
  must_fix_before_briefing: '交底前必须清',
  survey_dependent: '量房后自然消/复判',
  envelope_approximation: '模型包络近似/非物理需求',
};
const originalLog = console.log;
const originalWarn = console.warn;
if (jsonOutput) {
  // Keep stdout reserved for the machine-readable result. Layout resolution may log warnings.
  console.log = () => undefined;
  console.warn = () => undefined;
}
let result: MepLintResult;
try {
  result = runMepLint();
  // DEC-2026-10-17-R19 交付契约：must_fix 清零之外，报告里存活的每个 warning 类
  // 必须在 config/mep-warning-adjudication.yaml 表态（accepted + DEC 全引 + 复核
  // owner/trigger）；未表态的类本身成为 must_fix error——「全绿」才等价于「可交出
  // 人工检验并落地」，而不是还挂着一堆低级问题。
  const registry = parseMepWarningAdjudication(readFileSync('config/mep-warning-adjudication.yaml', 'utf8'));
  appendUnadjudicatedWarningFindings(result, registry);
} finally {
  console.log = originalLog;
  console.warn = originalWarn;
}
if (jsonOutput) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} else {
  process.stdout.write(`MEP lint: ${lintLevel(result)} (${result.counts.errors} errors, ${result.counts.warnings} warnings)\n`);
  for (const item of [...result.errors, ...result.warnings]) process.stdout.write(`${item.level.toUpperCase()} [${item.code}] ${item.message}\n`);
  process.stdout.write('warning 分桶（含 error，每桶 count = 该桶各类计数之和）：\n');
  for (const category of MEP_LINT_CATEGORIES) {
    const bucket = result.categories?.[category];
    if (!bucket) continue; // 调用方自建 result（未过分桶）时不输出汇总
    const detail = bucket.codes.map((entry) => `${entry.code} ×${entry.count}`).join('、');
    process.stdout.write(`  ${category}（${CATEGORY_LABELS[category] ?? category}）: ${bucket.count}${detail ? ` — ${detail}` : ''}\n`);
  }
}
if (result.errors.length > 0) process.exitCode = 1;
