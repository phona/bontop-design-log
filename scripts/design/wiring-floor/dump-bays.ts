// 过程物：导出解算后的飘窗轮廓（只读）。
import { writeFileSync } from 'node:fs';
import * as yaml from 'js-yaml';
import { readFileSync } from 'node:fs';
import { resolveLayout } from '../../../server/layout-resolver.js';
import { parseOverlayFiles, mergeSceneElements } from '../../../server/overlay-merge.js';
import { buildBaySillGeometry } from '../../../shared/render/BaySillGeometry.js';
const geometry: any = yaml.load(readFileSync('config/layout/model-geometry.yaml', 'utf8'));
const layout = resolveLayout(geometry);
const elements = mergeSceneElements(layout.walls as any, parseOverlayFiles());
const out: any[] = [];
for (const el of elements as any[]) {
  if (el.type !== 'bay_sill') continue;
  const g: any = buildBaySillGeometry(el.wallRefs, layout.rooms as any, el.depth, el.front_path);
  const o = g.outline.map((p: any) => [Math.round(p.x * 1000) / 1000, Math.round(p.z * 1000) / 1000]);
  const xs = o.map((p: any) => p[0]); const zs = o.map((p: any) => p[1]);
  out.push({ id: el.id, depth: el.depth, sill: el.sill, height: el.height, bbox: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)], outline: o });
  console.log(el.id.padEnd(36), 'x[' + Math.min(...xs).toFixed(3), Math.max(...xs).toFixed(3) + '] z[' + Math.min(...zs).toFixed(3), Math.max(...zs).toFixed(3) + ']', 'depth', el.depth, 'sill', el.sill, 'height', el.height, 'pts', o.length);
}
writeFileSync('tmp/capture/wiring-20261205/bays.json', JSON.stringify(out));
