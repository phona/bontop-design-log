/**
 * CLI：从当前 config 导出带尺寸标注的平面图（npm run export:plan:dims）→ tmp/capture/plan-export/floor-plan.svg。
 *
 * 命令名：仓里原有的 `export:plan` 是 1:50 示意图（export:dxf + scripts/render/plan/render-plan.py），
 * 与本命令是两个产物，互不替代（2026-11-30 验收人裁定）。
 *
 * 几何与 export:dxf 同一条链路：ProjectCatalog（layout-resolver）+ mergeSceneElements（overlay-merge）
 * → shared/plan/floor-plan.ts 装配。与 export:dxf 一样 fail-closed：任何定位 / 解析失败
 * （result.errors 非空）即抛错、非零退出、不写文件——不交付一张缺墙 / 缺符号的施工定位图。
 * 产物目录被 git 忽略（过程物不进 git）。
 */

import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProjectCatalog } from '../../../server/project-catalog.js';
import { mergeSceneElements, parseOverlayFiles } from '../../../server/overlay-merge.js';
import { buildFloorPlan, toSvg } from '../../../shared/plan/floor-plan.js';

/** 仓根：由脚本位置推出（scripts/render/plan/ → 上三级），不依赖调用方 cwd（同 overlay-merge.ts 的 import.meta.dirname 做法）。 */
const ROOT = join(import.meta.dirname, '..', '..', '..');
/** 产物目录（同 export:dxf：tmp/capture/ 下，过程物不进 git）。 */
const OUT_DIR = join(ROOT, 'tmp', 'capture', 'plan-export');

function main(): void {
  const catalog = ProjectCatalog.load(ROOT);
  const walls = catalog.getWalls();
  const sceneElements = mergeSceneElements(walls, parseOverlayFiles());
  const rooms = catalog.getRooms();

  const result = buildFloorPlan({ walls, sceneElements, rooms });
  if (result.errors.length > 0) {
    for (const error of result.errors) console.error(`ERROR ${error}`);
    throw new Error(`平面图导出失败：${result.errors.length} 条定位 / 解析诊断，修复配置后重导`);
  }

  const svg = toSvg(result, { title: '平面布置图' });
  mkdirSync(OUT_DIR, { recursive: true });
  const outPath = join(OUT_DIR, 'floor-plan.svg');
  writeFileSync(outPath, svg, 'utf8');
  const size = statSync(outPath).size;
  if (size === 0) throw new Error(`平面图导出失败：产物为空（${outPath}）`);

  const counts = new Map<string, number>();
  for (const p of result.primitives) counts.set(p.layer, (counts.get(p.layer) ?? 0) + 1);
  console.log(`plan -> ${outPath} (${size} bytes)`);
  console.log(`walls: ${walls.length} (suppressed ${walls.filter((w) => w.suppressed).length})  rooms: ${rooms.length}`);
  console.log(`dimension chains: ${result.dimensions.length}  room dims: ${result.roomDimensions.length}`);
  for (const [layer, count] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`  ${layer.padEnd(14)} ${count}`);
  for (const d of result.roomDimensions) console.log(`  ${d.roomId.padEnd(16)} 净宽 ${d.clearWidth} × 净深 ${d.clearDepth}`);
  if (result.warnings.length > 0) {
    console.log(`warnings (${result.warnings.length}):`);
    for (const w of result.warnings) console.log(`  - ${w}`);
  }
}

main();
