import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { loadOverlayDoc } from '../../../server/overlay-merge.js';
import { resolveLayout } from '../../../server/layout-resolver.js';
import { multiPanelSlidingDoorGeometry } from '../../../shared/render/MultiPanelSlidingDoorGeometry.js';
import type { VertexLayoutYaml } from '../../../shared/types.js';
import { isWallSuppressed } from '../../../shared/suppression.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');

interface OverlayElement {
  id: string;
  type: string;
  points?: Array<{ x: number; z: number }>;
  wall?: string;
  walls?: string[];
  open?: boolean;
  line_anchor?: { wall: string; wall_side: 'north' | 'south' | 'east' | 'west'; along: number };
  start_wall?: { wall: string; wall_side: 'north' | 'south' | 'east' | 'west' };
  end_wall?: { wall: string; wall_side: 'north' | 'south' | 'east' | 'west' };
  panels?: number;
  height?: number;
  stack_side?: 'north' | 'south' | 'east' | 'west';
  frame_side?: 'north' | 'south' | 'east' | 'west';
  frame_depth?: number;
  leaf_thickness?: number;
}

function main() {
  const geomPath = path.join(ROOT, 'config/layout/model-geometry.yaml');

  // S1 搬迁（issue #98）：原 config/layout/overlay.yaml 拆为 envelope 三文件，合并读
  const overlay = loadOverlayDoc() as {
    elements?: OverlayElement[];
  };
  const geom = yaml.load(fs.readFileSync(geomPath, 'utf8')) as VertexLayoutYaml;
  const layout = resolveLayout(geom);

  const errors: string[] = [];

  // suppress 改判（2026-11-07 issue #98 第三阶段 S3）：被 suppress 的墙（玻璃幕墙/实体已删除）
  // 不产生实体盒、不进碰撞，判定读墙条目自身的 suppressed 属性，权威实现 shared/suppression.ts。
  const solidWalls = layout.walls.filter(w => !isWallSuppressed(w));
  console.log(`  solid walls (collision expected): ${solidWalls.length}`);

  const curtainRuns = (overlay.elements ?? []).filter(el => el.type === 'curtain_run');
  console.log(`  curtain_run elements (collision expected): ${curtainRuns.length}`);

  for (const cr of curtainRuns) {
    const hasPoints = cr.points && cr.points.length >= 2;
    const hasWallRef = cr.wall || cr.walls;
    if (!hasPoints && !hasWallRef) {
      errors.push(`curtain_run "${cr.id}" has neither points nor wall ref — cannot generate collision`);
    }
  }

  const railings = (overlay.elements ?? []).filter(el => el.type === 'railing_run');
  console.log(`  railing_run elements (no collision, by design): ${railings.length}`);

  const collidableTypes = new Set(['wall', 'curtain_run', 'wall_run']);
  // 面层配方（2026-11-07 issue #98 第三阶段 S4 下沉）不再是元素类型，天然不进本清单：
  // 贴砖/涂装带住在 wall.finish、防水台贴砖与飘窗涂装住在 bay_sill.finish、顶面涂装住在
  // 房间特征——它们都是「要刷漆/贴砖的声明面」，不产碰撞体、不进 first-person 碰撞
  // （与下沉前 wall_region/sill_region/paint_region/paint_sill_region/paint_ceiling_region
  // 被登记为 non-collidable 是同一结论）。漏登记新元素类型仍会 fail-closed 报 unknown。
  const nonCollidableTypes = new Set(['floor_region', 'bay_sill', 'railing_run', 'frosted_privacy', 'shower_screen', 'curtain', 'skirting_region', 'pipe_box', 'wall_fill', 'surface_strip', 'demo_door', 'demo_railing']); // 踢脚线/包管盒/墙面找平层都是饰面，不占通道、不进 first-person 碰撞；表面剥离/待拆门体/待拆栏杆只进拆改检视层，不渲染
  const conditionalCollidableTypes = new Set(['sliding_door_run', 'pocket_door_run', 'single_pocket_door_run', 'multi_panel_sliding_door_run']);

  for (const el of overlay.elements ?? []) {
    if (!collidableTypes.has(el.type) && !nonCollidableTypes.has(el.type) && !conditionalCollidableTypes.has(el.type)) {
      errors.push(`unknown element type "${el.type}" (id: ${el.id}) — update collision-utils.ts and this script`);
    }
  }

  const slidingDoors = (overlay.elements ?? []).filter(el => el.type === 'sliding_door_run' || el.type === 'pocket_door_run' || el.type === 'single_pocket_door_run' || el.type === 'multi_panel_sliding_door_run') as Array<OverlayElement & { open?: boolean }>;
  console.log(`  sliding_door_run / pocket_door_run / single_pocket_door_run / multi_panel_sliding_door_run elements: ${slidingDoors.length}`);
  for (const sd of slidingDoors) {
    if (sd.type === 'multi_panel_sliding_door_run') {
      try {
        multiPanelSlidingDoorGeometry(sd as Parameters<typeof multiPanelSlidingDoorGeometry>[0], layout.walls);
      } catch (error) {
        errors.push(`"${sd.type}" "${sd.id}" cannot generate collision: ${(error as Error).message}`);
      }
      continue;
    }
    if (sd.open === false && !(sd.points && sd.points.length >= 2)) {
      errors.push(`"${sd.type}" "${sd.id}" is closed but has no points — cannot generate collision`);
    }
  }

  // hinged_glass_door / glass_infill 检查已删（issue #98 第三阶段 S1：overlay 0 元素，类型退场）。

  if (errors.length > 0) {
    console.error('\nFAIL:');
    for (const e of errors) console.error(`  ✗ ${e}`);
    process.exit(1);
  }

  console.log('\nverify-collision-coverage: OK');
}

main();
