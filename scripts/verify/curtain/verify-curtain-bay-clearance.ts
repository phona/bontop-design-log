/**
 * 门禁：帘轨（curtain）与窗帘盒（ceiling zone trade=curtain_box）不得落在上飘窗盒实体内。
 *
 * 为什么有这道门禁（2026-12-11）：全屋美学评审查出「客房窗帘装不上」——客房南墙的
 * 上飘窗盒（业主口语「沉箱」）是自墙线向室内挑 1.16m、竖向占 2.150~2.885 的混凝土实体，
 * 帘轨（轨顶 2.80）与旧窗帘盒（完成面 2.735）都落在盒体里：轨道装不上、帘布上半段埋进
 * 混凝土。同类缺陷在书房南飘窗上完全一样（降轨前竖向交叠 0.587m）。两处已按业主
 * 2026-12-09/10 主卧裁定（「窗帘盒是得坐在上飘窗下面的」）改为：轨顶 ≤ 飘窗底 − 0.03、
 * 薄窗帘盒挂在飘窗顶板底之下（bottom = 飘窗底 − 0.10、host_top = 飘窗底）。
 *
 * 判定口径（业主 2026-12-11 交办，写死在本文件里，不散落各处）：
 *   盒体实体 = 自墙线向室内挑 depth、竖向占 [sill, sill + height]（shared/render/BaySillGeometry
 *   的单一实现，与 3D/DXF/算量同源）；
 *   帘轨或窗帘盒的水平投影落在盒体平面范围内 **且** 高度区间与盒体相交 → 冲突。
 *   轨道在飘窗前缘之外（盒体平面范围外）→ 不算冲突。
 *
 * 处置口径：
 *   - 已在 config/open-items.yaml 登记（object_ids 命中）→ warning，指名 open-item；
 *   - 未登记 → **error**（fail-closed）：同类的下一个缺陷必须带 owner 与触发条件落进未决台账，
 *     不许沉默存在（AGENTS.md 决策铁律第 1 条）。
 */

import { readFileSync } from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { resolveLayout } from '../../../server/layout-resolver.js';
import { mergeSceneElements, parseOverlayFiles } from '../../../server/overlay-merge.js';
import { loadCeilingConfig } from '../../../server/config-loader.js';
import { buildBaySillGeometry } from '../../../shared/render/BaySillGeometry.js';
import { ceilingZoneBottomY } from '../../../shared/ceiling-takeoff.js';
import { describeOpenItem, loadOpenItems, openItemByObjectId } from '../../../shared/open-items-index.js';

const EPS = 1e-6;

interface Bay {
  id: string;
  depth: number;
  sill: number;
  height: number;
  outline: { x: number; z: number }[];
}

function pointInPolygon(point: { x: number; z: number }, polygon: { x: number; z: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a.z > point.z) !== (b.z > point.z) && point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

/** 矩形（吊顶分区 area）与盒体多边形是否相交（双向顶点互测，多边形非凸时也不会漏）。 */
function rectIntersectsPolygon(rect: number[], polygon: { x: number; z: number }[]): boolean {
  const corners = [
    { x: rect[0], z: rect[1] }, { x: rect[2], z: rect[1] },
    { x: rect[2], z: rect[3] }, { x: rect[0], z: rect[3] },
  ];
  if (corners.some((corner) => pointInPolygon(corner, polygon))) return true;
  if (polygon.some((vertex) => vertex.x >= rect[0] && vertex.x <= rect[2] && vertex.z >= rect[1] && vertex.z <= rect[3])) return true;
  return false;
}

function main(): void {
  const layout = resolveLayout(loadYaml(readFileSync('config/layout/model-geometry.yaml', 'utf8')) as Parameters<typeof resolveLayout>[0]);
  const elements = mergeSceneElements(layout.walls as never, parseOverlayFiles());
  const zones = loadCeilingConfig();
  const roomHeights = new Map(layout.rooms.map((room) => [room.id, room.height]));

  const bays: Bay[] = elements
    .filter((element) => element.type === 'bay_sill')
    .map((element) => {
      const bay = element as Extract<typeof element, { type: 'bay_sill' }>;
      const geometry = buildBaySillGeometry(bay.wallRefs ?? [], layout.rooms as never, bay.depth, bay.front_path, bay.along);
      return { id: bay.id, depth: bay.depth, sill: bay.sill, height: bay.height, outline: geometry.outline };
    });

  const openItems = loadOpenItems();
  const registered = openItemByObjectId(openItems);
  const errors: string[] = [];
  const warnings: string[] = [];

  // ① 帘轨：帘布自 y=0.05 垂到 height−0.05、轨道在 height，故占位带取 [0.05, height]。
  for (const element of elements) {
    if (element.type !== 'curtain') continue;
    const curtain = element as Extract<typeof element, { type: 'curtain' }>;
    const points = curtain.points ?? [];
    if (points.length < 2) continue;
    const bottom = 0.05;
    const top = curtain.height;
    for (const point of points) {
      for (const bay of bays) {
        if (!pointInPolygon(point, bay.outline)) continue;
        const overlap = Math.min(top, bay.sill + bay.height) - Math.max(bottom, bay.sill);
        if (overlap <= EPS) continue;
        const detail = `帘轨 ${curtain.id} 的轨道点 (${point.x.toFixed(4)}, ${point.z.toFixed(4)}) 落在上飘窗盒 ${bay.id}（自墙线挑 ${bay.depth}m、竖向 ${bay.sill}~${(bay.sill + bay.height).toFixed(3)}m）实体内，竖向交叠 ${overlap.toFixed(3)}m —— 轨道装不上、帘布上半段埋进混凝土`;
        const openItem = registered.get(curtain.id);
        if (openItem) warnings.push(`[curtain_in_bay] ${detail}；已登记待决：${describeOpenItem(openItem)}`);
        else errors.push(`[curtain_in_bay] ${detail}；未登记未决项（须在 config/open-items.yaml 用 object_ids 登记该对象 id，并带 owner 与触发条件）`);
      }
    }
  }

  // ② 窗帘盒（吊顶分区 trade=curtain_box）：底/顶标高走 ceilingZoneBottomY 单一实现
  //    （声明 bottom 时 = 薄盒盒底，未声明时 = 房间层高 − thickness）。
  for (const zone of zones) {
    if (zone.trade !== 'curtain_box') continue;
    if (zone.area === undefined || zone.thickness === undefined) continue;
    const roomHeight = roomHeights.get(zone.room) ?? 2.8;
    const bottom = ceilingZoneBottomY(zone, roomHeight);
    const top = bottom + zone.thickness;
    for (const bay of bays) {
      if (!rectIntersectsPolygon(zone.area, bay.outline)) continue;
      const overlap = Math.min(top, bay.sill + bay.height) - Math.max(bottom, bay.sill);
      if (overlap <= EPS) continue;
      const detail = `窗帘盒 ${zone.id}（完成面 ${bottom.toFixed(3)}~${top.toFixed(3)}m、平面 x[${zone.area[0]}, ${zone.area[2]}] z[${zone.area[1]}, ${zone.area[3]}]）落在上飘窗盒 ${bay.id}（自墙线挑 ${bay.depth}m、竖向 ${bay.sill}~${(bay.sill + bay.height).toFixed(3)}m）实体内，竖向交叠 ${overlap.toFixed(3)}m —— 盒体建在混凝土里`;
      const openItem = registered.get(zone.id);
      if (openItem) warnings.push(`[curtain_box_in_bay] ${detail}；已登记待决：${describeOpenItem(openItem)}`);
      else errors.push(`[curtain_box_in_bay] ${detail}；未登记未决项（须在 config/open-items.yaml 用 object_ids 登记该对象 id，并带 owner 与触发条件）`);
    }
  }

  for (const warning of warnings) console.warn(`WARN  ${warning}`);
  for (const error of errors) console.error(`ERROR ${error}`);

  if (errors.length > 0) {
    console.error(`\ncurtain/bay clearance: ${errors.length} error(s), ${warnings.length} warning(s)`);
    process.exit(1);
  }
  console.log(`curtain/bay clearance: OK (${warnings.length} warning(s), ${bays.length} bay_sill)`);
}

main();
