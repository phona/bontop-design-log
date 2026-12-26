/**
 * 完成面呈现模式（2026-12-25 业主批准）：给模型截图/Gemini 底图用的完成面视图，
 * 与工程协调视图（HVAC/MEP 层开、吊顶半透、内机管线可见，查碰撞用）分开。
 *
 * 病根：截图继承工程视图，底面板盒/终端背板/裙边硬边被 AI 渲染误读成吊顶凹龛
 * （实物是平顶、格栅齐平嵌入）。本模式只做呈现层：
 *  - 隐藏腔内/检视构件（内机包络、管线、标注、线框、拆改幽灵体、底面板本体盒）；
 *  - 补完成面封板（原顶板面、带底面风口的平顶整板开孔、侧出百叶白色背板），
 *    封板几何全部由 config 声明（吊顶分区 area / 风口 position+尺寸）派生，
 *    不进配置、不进工程量、不改任何几何数据；
 *  - 关闭后期轮廓描边由 HouseScene/RenderPostPipeline 配合（setOutlineEnabled）。
 *
 * 开关：HouseScene.setFinishedPresentation(true/false)，拍摄脚本
 * `npm run shots:views -- --presentation finished`。关闭时逐项恢复开启前状态。
 */
import * as THREE from 'three';
import type { HvacTerminal, ProjectRenderFactsProjection } from '@shared/types';
import type { SceneBatcher } from './SceneBatcher.js';
import { buildMixedRectangleOutline } from './CeilingZoneBuilder.js';
import { ceilingFrameBodyOutline, ceilingFrameContourPoints, resolveCeilingFrame } from '@shared/ceiling-frame';
import { assertContourPlate, isLabelType } from '@shared/render-infrastructure';

export interface PlanRect { x1: number; z1: number; x2: number; z2: number }

/** 工程/检视构件的 userData.type：完成面模式一律隐藏（外机 anchor 除外，见谓词）。 */
export const FINISHED_HIDDEN_TYPES: ReadonlySet<string> = new Set([
  'hvac_unit_envelope',
  'hvac_condensate_candidate',
  'hvac_reference_constraint',
  'mep_coordination_route',
  'mep_route_bend',
  'mep_route_visual_overlay',
  'electrical_topology_panel',
  'electrical_topology_circuit',
  'electrical_topology_edge',
  'annotation',
  'renovation_region',
  'new_partition_region',
  'demolition_region',
]);

export function isFinishedHiddenObject(object: THREE.Object3D): boolean {
  if ((object as THREE.Sprite).isSprite) return true;
  if ((object as THREE.Line).isLine || (object as THREE.LineSegments).isLineSegments) return true; // GridHelper 亦属 LineSegments
  const type = object.userData?.type as string | undefined;
  if (isLabelType(type)) return true; // 标注默认隐藏（基础设施规则）
  if (!type) return false;
  if (type === 'hvac_equipment') {
    // 内机/取电 anchor 是吊顶内辅助实体；外机是阳台实物，完成面保留。
    return object.userData?.hvacKind !== 'outdoor';
  }
  return FINISHED_HIDDEN_TYPES.has(type);
}

/** 底面风口在平面上的占位矩形（length=世界 x 向宽、grille_height=世界 z 向长，types.ts 口径）。 */
export function bottomTerminalRect(terminal: HvacTerminal): PlanRect | null {
  if ((terminal.mount_face ?? 'bottom') !== 'bottom') return null;
  if (terminal.kind === 'unit_panel') return null;
  const w = terminal.length ?? (terminal.system === 'return_air' ? 0.6 : 0.8);
  const d = terminal.grille_height ?? (terminal.system === 'return_air' ? 0.25 : 0.15);
  const { x, z } = terminal.position;
  return { x1: x - w / 2, z1: z - d / 2, x2: x + w / 2, z2: z + d / 2 };
}

function intersectRect(a: PlanRect, b: PlanRect): PlanRect | null {
  const r = { x1: Math.max(a.x1, b.x1), z1: Math.max(a.z1, b.z1), x2: Math.min(a.x2, b.x2), z2: Math.min(a.z2, b.z2) };
  return r.x2 > r.x1 && r.z2 > r.z1 ? r : null;
}

/** base 减去全部 holes，返回剩余矩形条（封板开孔用；holes 可越界/重叠）。 */
export function subtractRects(base: PlanRect, holes: PlanRect[]): PlanRect[] {
  let rects = [base];
  for (const hole of holes) {
    const next: PlanRect[] = [];
    for (const rect of rects) {
      const cut = intersectRect(rect, hole);
      if (!cut) { next.push(rect); continue; }
      if (cut.x1 > rect.x1) next.push({ x1: rect.x1, z1: rect.z1, x2: cut.x1, z2: rect.z2 });
      if (cut.x2 < rect.x2) next.push({ x1: cut.x2, z1: rect.z1, x2: rect.x2, z2: rect.z2 });
      if (cut.z1 > rect.z1) next.push({ x1: cut.x1, z1: rect.z1, x2: cut.x2, z2: cut.z1 });
      if (cut.z2 < rect.z2) next.push({ x1: cut.x1, z1: cut.z2, x2: cut.x2, z2: rect.z2 });
    }
    rects = next;
  }
  return rects.filter((r) => r.x2 - r.x1 > 0.001 && r.z2 - r.z1 > 0.001);
}

const COVER_COLOR = 0xf4f1ea; // 暖白完成面（与吊顶 #f2f2ef 同族，略暖压蓝灰）
const PLATE_DROP = 0.001; // 封板比分区底面低 1mm，避免与既有 slab 共面闪烁

export interface FinishedPresentationRoots {
  scene: THREE.Scene;
  exportRoot: THREE.Object3D;
  viewOnlyRoot: THREE.Object3D;
  batcher: SceneBatcher;
  /** kind=unit_panel 的底面板本体 unit（合批显隐走 batcher 桥接）。 */
  panelUnits: THREE.Object3D[];
  projection?: ProjectRenderFactsProjection;
}

export class FinishedPresentation {
  private coverGroup: THREE.Group | null = null;
  private hiddenSnapshot = new Map<THREE.Object3D, boolean>();
  private batchHidden: THREE.Object3D[] = [];
  private coverMaterial: THREE.MeshStandardMaterial | null = null;

  get active(): boolean { return this.coverGroup !== null; }

  apply(roots: FinishedPresentationRoots): void {
    if (this.active) return;
    const { scene, exportRoot, viewOnlyRoot, batcher, panelUnits, projection } = roots;

    const hide = (object: THREE.Object3D) => {
      if (!this.hiddenSnapshot.has(object)) this.hiddenSnapshot.set(object, object.visible);
      object.visible = false;
    };
    exportRoot.traverse((object) => { if (object !== exportRoot && isFinishedHiddenObject(object)) hide(object); });
    // 标注/Sprite 可能挂在 scene 根（不在 exportRoot 下），全场景扫一遍默认隐藏。
    scene.traverse((object) => { if (object !== scene && isFinishedHiddenObject(object)) hide(object); });
    // viewOnly 层只留给排水实物（龙头/地漏等完成面件），其余检视/幽灵/协调组全隐。
    for (const child of viewOnlyRoot.children) {
      if (child.name.startsWith('plumbing:') || child.name.startsWith('batch:plumbing')) continue;
      hide(child);
    }
    // 底面板本体盒：完成面是平顶整板（下方封板替代），面板盒+边框不再单独读成凹龛边界。
    for (const unit of panelUnits) {
      batcher.setUnitVisible(unit, false);
      hide(unit);
      this.batchHidden.push(unit);
    }

    this.coverMaterial = new THREE.MeshStandardMaterial({
      color: COVER_COLOR, roughness: 0.95, metalness: 0, side: THREE.DoubleSide,
    });
    const group = new THREE.Group();
    group.name = 'FINISHED_PRESENTATION_COVERS';
    group.userData = { type: 'finished_presentation_cover' };
    this.buildOriginalCeilingPlates(exportRoot, group);
    if (projection) {
      this.buildFlatCeilingCovers(exportRoot, projection, group);
      this.buildLouvreBackPlates(projection, group);
    }
    scene.add(group);
    this.coverGroup = group;
  }

  restore(batcher: SceneBatcher): void {
    if (!this.active) return;
    for (const [object, visible] of this.hiddenSnapshot) object.visible = visible;
    this.hiddenSnapshot.clear();
    for (const unit of this.batchHidden) batcher.setUnitVisible(unit, true);
    this.batchHidden = [];
    if (this.coverGroup) {
      this.coverGroup.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) mesh.geometry.dispose();
      });
      this.coverGroup.removeFromParent();
      this.coverGroup = null;
    }
    this.coverMaterial?.dispose();
    this.coverMaterial = null;
  }

  private addPlate(group: THREE.Group, rect: PlanRect, y: number, name: string): void {
    const w = rect.x2 - rect.x1;
    const d = rect.z2 - rect.z1;
    if (w <= 0.001 || d <= 0.001) return;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), this.coverMaterial!);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set((rect.x1 + rect.x2) / 2, y, (rect.z1 + rect.z2) / 2);
    mesh.name = name;
    mesh.userData = { type: 'finished_presentation_cover' };
    group.add(mesh);
  }

  /**
   * 带凹弧/圆角轮廓分区的封板：按分区真实轮廓（buildMixedRectangleOutline）
   * 铺板、风口矩形作孔。矩形封板会把弧角方角填平，弧线带读成凹进墙体的
   * 水平弧面（2026-12-26 业主指出）；轮廓封板让弧角底面顺弧收口。
   */
  private addOutlinePlate(
    group: THREE.Group,
    zone: ProjectRenderFactsProjection['ceiling'][number],
    holes: PlanRect[],
    y: number,
    name: string,
  ): boolean {
    const [x1, z1, x2, z2] = zone.area!;
    const radii = { nw: 0, ne: 0, se: 0, sw: 0 } as Record<'nw' | 'ne' | 'se' | 'sw', number>;
    const fillets = { nw: 0, ne: 0, se: 0, sw: 0 } as Record<'nw' | 'ne' | 'se' | 'sw', number>;
    for (const corner of ['nw', 'ne', 'se', 'sw'] as const) {
      radii[corner] = zone.corner_radii?.[corner] ?? zone.corner_radius ?? 0;
      fillets[corner] = zone.concave_fillets?.[corner] ?? 0;
    }
    const outline = buildMixedRectangleOutline(x1, z1, x2, z2, radii, fillets, zone.concave_fillets_open);
    if (!outline) throw new Error(`FinishedPresentation: 分区 ${zone.id} 轮廓解算失败，拒绝矩形填平降级`);
    assertContourPlate(outline, holes, `分区 ${zone.id}`);
    const cx = (x1 + x2) / 2;
    const cz = (z1 + z2) / 2;
    const shape = new THREE.Shape();
    outline.forEach((point, index) => {
      const lx = point.x - cx;
      const ly = cz - point.z;
      if (index === 0) shape.moveTo(lx, ly);
      else shape.lineTo(lx, ly);
    });
    shape.closePath();
    for (const hole of holes) {
      const cut = intersectRect({ x1, z1, x2, z2 }, hole);
      if (!cut) continue;
      const path = new THREE.Path();
      path.moveTo(cut.x1 - cx, cz - cut.z1);
      path.lineTo(cut.x2 - cx, cz - cut.z1);
      path.lineTo(cut.x2 - cx, cz - cut.z2);
      path.lineTo(cut.x1 - cx, cz - cut.z2);
      path.closePath();
      shape.holes.push(path);
    }
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), this.coverMaterial!);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(cx, y, cz);
    mesh.name = name;
    mesh.userData = { type: 'finished_presentation_cover' };
    group.add(mesh);
    return true;
  }

  /**
   * 原顶板面：房间原顶 mesh（type=ceiling）本就存在，但材质蓝灰、与边吊裙边之间
   * 读成镂空；在其标高下 2mm 铺暖白实面，框内开口读作刷白原顶。
   * 标高取原顶 mesh 自身包围盒（客餐厅 2.815，量房餐厅 2826/客厅 2820 口径的模型值）。
   */
  private buildOriginalCeilingPlates(exportRoot: THREE.Object3D, group: THREE.Group): void {
    exportRoot.traverse((object) => {
      if (object.userData?.type !== 'ceiling' || !(object as THREE.Mesh).isMesh) return;
      const box = new THREE.Box3().setFromObject(object);
      if (!Number.isFinite(box.min.x)) return;
      this.addPlate(
        group,
        { x1: box.min.x, z1: box.min.z, x2: box.max.x, z2: box.max.z },
        box.min.y - 0.002,
        `finished:original-ceiling:${object.name}`,
      );
    });
  }

  /**
   * 平顶整板：凡含底面风口的吊顶分区（玄关平顶、设备横带、卧室门头盒等），
   * 在分区底面铺连续封板、只在风口占位处开孔——格栅齐平嵌在平顶里，
   * 中间隔/边距都是实心板面，不再有面板盒凹龛读法。分区底面标高取分区组包围盒底。
   */
  private buildFlatCeilingCovers(
    exportRoot: THREE.Object3D,
    projection: ProjectRenderFactsProjection,
    group: THREE.Group,
  ): void {
    if (projection.hvac.status !== 'implemented') return;
    const terminals = projection.hvac.diagram.terminals;
    for (const zone of projection.ceiling) {
      if (!zone.area) continue;
      // 框实体封板跟随轮廓：带体环面（外矩形 − 轮廓开口）铺板，矩形封板会
      // 把开口与弧角填平。带底无风口孔时带体本身已是完成面，仍铺一层同形
      // 封板统一暖白色（与其它平顶封板同口径），不改变几何。
      if (zone.frame) {
        const zoneGroup = exportRoot.getObjectByName(`ceiling:${zone.id}`);
        if (!zoneGroup) continue;
        const box = new THREE.Box3().setFromObject(zoneGroup);
        if (!Number.isFinite(box.min.y)) continue;
        const resolved = resolveCeilingFrame(zone.frame, zone); // fail-closed：框解算失败不静默跳过封板
        const [ox1, oz1, ox2, oz2] = resolved.outer;
        const cx = (ox1 + ox2) / 2;
        const cz = (oz1 + oz2) / 2;
        const shape = new THREE.Shape();
        if (resolved.form === 'body') {
          // body：轮廓即实体，封板 = 轮廓面（波浪跟随）− 底面风口/维修口孔；
          // 轮廓内不是开口，不得按 ring 把体内挖空。
          ceilingFrameBodyOutline(zone.frame).forEach((point, index) => {
            const lx = point.x - cx;
            const ly = cz - point.z;
            if (index === 0) shape.moveTo(lx, ly);
            else shape.lineTo(lx, ly);
          });
          shape.closePath();
          const base: PlanRect = { x1: ox1, z1: oz1, x2: ox2, z2: oz2 };
          const bodyHoles = terminals.map(bottomTerminalRect).filter((r): r is PlanRect => r !== null)
            .map((r) => intersectRect(base, r)).filter((r): r is PlanRect => r !== null);
          assertContourPlate(ceilingFrameBodyOutline(zone.frame), bodyHoles, `框 ${zone.id}`);
          for (const rect of terminals.map(bottomTerminalRect).filter((r): r is PlanRect => r !== null)) {
            const cut = intersectRect(base, rect);
            if (!cut) continue;
            const path = new THREE.Path();
            path.moveTo(cut.x1 - cx, cz - cut.z1);
            path.lineTo(cut.x2 - cx, cz - cut.z1);
            path.lineTo(cut.x2 - cx, cz - cut.z2);
            path.lineTo(cut.x1 - cx, cz - cut.z2);
            path.closePath();
            shape.holes.push(path);
          }
        } else {
          shape.moveTo(ox1 - cx, cz - oz1);
          shape.lineTo(ox2 - cx, cz - oz1);
          shape.lineTo(ox2 - cx, cz - oz2);
          shape.lineTo(ox1 - cx, cz - oz2);
          shape.closePath();
          const hole = new THREE.Path();
          ceilingFrameContourPoints(zone.frame).reverse().forEach((point, index) => {
            const lx = point.x - cx;
            const ly = cz - point.z;
            if (index === 0) hole.moveTo(lx, ly);
            else hole.lineTo(lx, ly);
          });
          hole.closePath();
          shape.holes.push(hole);
        }
        const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), this.coverMaterial!);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(cx, resolved.bottom - PLATE_DROP, cz);
        mesh.name = `finished:frame-ceiling:${zone.id}`;
        mesh.userData = { type: 'finished_presentation_cover' };
        group.add(mesh);
        continue;
      }
      const [x1, z1, x2, z2] = zone.area;
      const base: PlanRect = { x1, z1, x2, z2 };
      const holes = terminals
        .map(bottomTerminalRect)
        .filter((r): r is PlanRect => r !== null)
        .filter((r) => intersectRect(base, r) !== null);
      if (!holes.length) continue;
      const zoneGroup = exportRoot.getObjectByName(`ceiling:${zone.id}`);
      if (!zoneGroup) continue;
      const box = new THREE.Box3().setFromObject(zoneGroup);
      if (!Number.isFinite(box.min.y)) continue;
      const hasOutlineTreatment = Object.values(zone.concave_fillets ?? {}).some((v) => (v ?? 0) > 0)
        || Object.values(zone.corner_radii ?? {}).some((v) => (v ?? 0) > 0)
        || (zone.corner_radius ?? 0) > 0 || !!zone.wave_edge;
      if (hasOutlineTreatment && this.addOutlinePlate(group, zone, holes, box.min.y - PLATE_DROP, `finished:flat-ceiling:${zone.id}`)) {
        continue;
      }
      for (const rect of subtractRects(base, holes)) {
        this.addPlate(group, rect, box.min.y - PLATE_DROP, `finished:flat-ceiling:${zone.id}`);
      }
    }
  }

  /**
   * 侧出白色线型百叶背板：终端几何的背板盒是深灰（栅间透深灰细缝的构造），
   * 完成面/底图里读成黑百叶。在叶片与背板盒之间插暖白薄板，栅缝只剩浅灰影缝。
   * 位置由 west 面终端声明派生（同 x 面合并为一条拉通背板）。
   */
  private buildLouvreBackPlates(projection: ProjectRenderFactsProjection, group: THREE.Group): void {
    if (projection.hvac.status !== 'implemented') return;
    const byFace = new Map<number, { z1: number; z2: number; y1: number; y2: number }>();
    for (const t of projection.hvac.diagram.terminals) {
      if (t.mount_face !== 'west' || t.finish !== 'white_linear_louver') continue;
      const len = t.length ?? 0.8;
      const h = t.grille_height ?? 0.15;
      const key = Math.round(t.position.x * 1000);
      const cur = byFace.get(key) ?? { z1: Infinity, z2: -Infinity, y1: Infinity, y2: -Infinity };
      cur.z1 = Math.min(cur.z1, t.position.z - len / 2);
      cur.z2 = Math.max(cur.z2, t.position.z + len / 2);
      cur.y1 = Math.min(cur.y1, t.position.y - h / 2);
      cur.y2 = Math.max(cur.y2, t.position.y + h / 2);
      byFace.set(key, cur);
    }
    for (const [key, ext] of byFace) {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(ext.z2 - ext.z1, ext.y2 - ext.y1),
        this.coverMaterial!,
      );
      mesh.rotation.y = -Math.PI / 2;
      // 叶片在声明面以西约 4-10mm、背板盒在以东 3-13mm；薄板插在声明面以东 2.5mm。
      mesh.position.set(key / 1000 + 0.0025, (ext.y1 + ext.y2) / 2, (ext.z1 + ext.z2) / 2);
      mesh.name = 'finished:louvre-back-plate';
      mesh.userData = { type: 'finished_presentation_cover' };
      group.add(mesh);
    }
  }
}
