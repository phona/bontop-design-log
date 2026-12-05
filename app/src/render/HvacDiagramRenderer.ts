import * as THREE from 'three';
import type {
  CeilingZone,
  ElectricalPoint,
  HvacAnchor,
  HvacDiagram,
  HvacReferenceConstraint,
  HvacStatus,
  HvacTerminal,
  Vec3,
  VrfOutdoorUnit,
} from '@shared/types';

export interface HvacDiagramSources {
  ceiling: CeilingZone[];
  electrical: ElectricalPoint[];
  outdoor: VrfOutdoorUnit[];
}

const STATUS_COLOR: Record<HvacStatus, number> = {
  confirmed: 0x38bdf8,
  inferred: 0xf59e0b,
  pending: 0x94a3b8,
};

function disposeObject(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = mesh.material;
    if (Array.isArray(material)) material.forEach((item) => item.dispose());
    else material?.dispose();
  });
}

function material(status: HvacStatus, dashed = false): THREE.Material {
  const opacity = status === 'pending' ? 0.28 : status === 'inferred' ? 0.52 : 0.78;
  if (dashed) {
    return new THREE.LineDashedMaterial({
      color: STATUS_COLOR[status], transparent: true, opacity,
      dashSize: status === 'pending' ? 0.14 : 0.22, gapSize: 0.12,
    });
  }
  return new THREE.MeshStandardMaterial({ color: STATUS_COLOR[status], transparent: true, opacity, roughness: 0.55 });
}

/** 内机暂定包络（米）：非实机尺寸，仅用于口位可达性预演；长边沿边吊走向（x 向）。DEC-2026-10-27-R03。
 *  2026-12-04 业主裁定：包络中心不再硬编码 2.65，改由 ceiling.yaml 内机的 height 派生。
 *  height 语义 = 包络顶面（见 shared/mep-hvac-lint.ts ceilingSurfaceY 注），故中心 = height − height/2。
 *  fallback 2.65 仅为缺 height 的旧 fixture 兜底，不再是真值。 */
export const INDOOR_UNIT_ENVELOPE = { width: 0.9, height: 0.25, depth: 0.5, fallbackCenterY: 2.65 } as const;

/** 包络中心高 = 声明顶面 − 半包络高（config height 为顶面语义）。 */
export function indoorEnvelopeCenterY(topY: number | undefined): number {
  return (topY ?? INDOOR_UNIT_ENVELOPE.fallbackCenterY + INDOOR_UNIT_ENVELOPE.height / 2) - INDOOR_UNIT_ENVELOPE.height / 2;
}

export class HvacDiagramRenderer {
  readonly group = new THREE.Group();
  private readonly coordinationGroup = new THREE.Group();
  private coordinationParent?: THREE.Object3D;
  private rootsConfigured = false;
  private coordinationOpacity = 1;
  private readonly unitEnvelopes = new Map<string, THREE.Group>();
  private highlightTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly scene: THREE.Scene) {
    this.group.name = 'HVAC_DIAGRAM';
    this.coordinationGroup.name = 'HVAC_COORDINATION';
    this.group.add(this.coordinationGroup);
    this.attach();
  }

  /** Reattach persistent HVAC roots after a HouseScene rebuild. */
  attach(exportRoot?: THREE.Object3D, viewOnlyRoot?: THREE.Object3D): void {
    const coordinationParent = viewOnlyRoot ?? this.coordinationParent ?? this.group;
    this.coordinationParent = coordinationParent;
    if (viewOnlyRoot) {
      this.rootsConfigured = true;
      if (this.group.parent === this.scene) this.scene.remove(this.group);
      if (this.coordinationGroup.parent !== coordinationParent) {
        this.coordinationGroup.parent?.remove(this.coordinationGroup);
        coordinationParent.add(this.coordinationGroup);
      }
      return;
    }
    if (this.group.parent !== this.scene) this.scene.add(this.group);
  }

  render(planId: string, diagram: HvacDiagram, sources: HvacDiagramSources): void {
    if (this.rootsConfigured) this.attach(undefined, this.coordinationParent);
    else this.attach();
    this.clear();
    for (const terminal of diagram.terminals) {
      if (terminal.kind !== 'condensate_drain_candidate') continue;
      this.addCandidate(planId, terminal);
    }
    for (const constraint of diagram.reference_constraints) this.addReferenceConstraint(planId, constraint);
    for (const zone of sources.ceiling) {
      if (zone.type !== 'ac_indoor' || zone.x === undefined || zone.z === undefined) continue;
      this.addIndoorUnitEnvelope(planId, zone.id, zone.x, zone.z, zone.height);
    }
  }

  /** 点检修口时高亮其服务的内机包络（琥珀填充增亮 + 轮廓加粗），2.5 秒后自动恢复；未找到返回 false。 */
  highlightUnit(unitId: string): boolean {
    const envelope = this.unitEnvelopes.get(unitId);
    if (!envelope || envelope.parent !== this.coordinationGroup) return false;
    if (this.highlightTimer) clearTimeout(this.highlightTimer);
    const boosted: Array<{ material: THREE.MeshStandardMaterial | THREE.LineBasicMaterial; opacity: number; emissive?: number; emissiveIntensity?: number }> = [];
    envelope.traverse((child) => {
      const mesh = child as THREE.Mesh;
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
      for (const item of mats) {
        if (item instanceof THREE.MeshStandardMaterial) {
          boosted.push({ material: item, opacity: item.opacity, emissive: item.emissive.getHex(), emissiveIntensity: item.emissiveIntensity });
          item.emissive.setHex(0xf59e0b);
          item.emissiveIntensity = 0.9;
          item.opacity = Math.min(1, item.opacity + 0.45);
        } else if (item instanceof THREE.LineBasicMaterial) {
          boosted.push({ material: item, opacity: item.opacity });
          item.opacity = Math.min(1, item.opacity + 0.4);
        }
      }
    });
    this.highlightTimer = setTimeout(() => {
      if (this.unitEnvelopes.get(unitId) !== envelope || envelope.parent !== this.coordinationGroup) return;
      for (const entry of boosted) {
        entry.material.opacity = entry.opacity;
        if (entry.material instanceof THREE.MeshStandardMaterial && entry.emissive !== undefined) {
          entry.material.emissive.setHex(entry.emissive);
          entry.material.emissiveIntensity = entry.emissiveIntensity ?? 1;
        }
      }
    }, 2500);
    return true;
  }

  setCoordinationVisible(visible: boolean): void {
    this.coordinationGroup.visible = visible;
  }

  isCoordinationVisible(): boolean {
    return this.coordinationGroup.visible;
  }

  setCoordinationOpacity(multiplier: number): void {
    this.coordinationOpacity = Math.max(0, Math.min(1, multiplier));
    this.coordinationGroup.traverse((object) => {
      const material = (object as THREE.Mesh).material;
      for (const item of Array.isArray(material) ? material : [material]) {
        if (!item) continue;
        const base = typeof item.userData?.hvacBaseOpacity === 'number' ? item.userData.hvacBaseOpacity : item.opacity;
        item.userData.hvacBaseOpacity = base;
        item.transparent = true;
        item.opacity = base * this.coordinationOpacity;
      }
    });
  }

  getCoordinationOpacity(): number { return this.coordinationOpacity; }

  clear(): void {
    if (this.highlightTimer) { clearTimeout(this.highlightTimer); this.highlightTimer = undefined; }
    this.unitEnvelopes.clear();
    while (this.coordinationGroup.children.length) {
      const child = this.coordinationGroup.remove(this.coordinationGroup.children[0]);
      disposeObject(child);
    }
  }

  /**
   * 内机简化包络（DEC-2026-10-27-R03）：repo 内无任何内机实测机身尺寸与服务侧数据，
   * 盒子是暂定包络（0.90×0.25×0.50），中心 y 由 ceiling.yaml 的 height（顶面语义）派生，
   * 与 3D 锚点 HvacBuilder.resolveAnchor 读同一个 height，不再硬编码 2.65（2026-12-04 业主裁定）。
   * 状态一律 inferred（琥珀色）、服务侧一律 pending（不编造方位），等厂家安装图终核。
   * 已确认的制冷剂配管锚点（indoor_living 等）另有其物，不动。
   */
  private addIndoorUnitEnvelope(planId: string, unitId: string, x: number, z: number, topY?: number): void {
    const objectId = `hvac:${planId}:unit:${unitId}`;
    const envelope = new THREE.Group();
    const fill = new THREE.Mesh(
      new THREE.BoxGeometry(INDOOR_UNIT_ENVELOPE.width, INDOOR_UNIT_ENVELOPE.height, INDOOR_UNIT_ENVELOPE.depth),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.22, roughness: 0.5 }),
    );
    envelope.add(fill);
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(fill.geometry),
      new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.6 }),
    );
    envelope.add(outline);
    envelope.position.set(x, indoorEnvelopeCenterY(topY), z);
    envelope.name = objectId;
    envelope.userData = {
      type: 'hvac_unit_envelope', objectId, unitId, status: 'inferred', service_side: 'pending',
      reason: `DEC-2026-10-27-R03 内机 ${unitId} 暂定包络：0.90×0.25×0.50（非实机尺寸，待厂家安装图确认）；服务侧待确认，检修口口位待厂家服务侧核实后复核。`,
    };
    this.coordinationGroup.add(envelope);
    this.unitEnvelopes.set(unitId, envelope);
  }

  dispose(): void {
    this.clear();
    this.group.parent?.remove(this.group);
  }

  private addCandidate(planId: string, terminal: HvacTerminal): void {
    const objectId = `hvac:${planId}:terminal:${terminal.id}`;
    const candidateGroup = new THREE.Group();
    candidateGroup.name = objectId;
    candidateGroup.userData = {
      type: 'hvac_condensate_candidate', objectId, name: terminal.id, reason: terminal.reason,
      status: terminal.status, system: terminal.system, notForConstruction: true,
      position: terminal.position, height: terminal.position.y,
    };
    const marker = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 8), new THREE.MeshStandardMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.55, roughness: 0.65 }));
    marker.position.set(terminal.position.x, terminal.position.y, terminal.position.z);
    marker.userData = { ...candidateGroup.userData, objectId: `${objectId}:marker` };
    candidateGroup.add(marker);
    const guide = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(terminal.position.x, terminal.position.y, terminal.position.z),
        new THREE.Vector3(terminal.position.x, terminal.position.y + 0.45, terminal.position.z),
      ]),
      new THREE.LineDashedMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.6, dashSize: 0.08, gapSize: 0.06 }),
    );
    guide.computeLineDistances();
    guide.userData = { ...candidateGroup.userData, objectId: `${objectId}:guide` };
    candidateGroup.add(guide);
    this.coordinationGroup.add(candidateGroup);
  }

  private addReferenceConstraint(planId: string, constraint: HvacReferenceConstraint): void {
    const { x1, x2, z1, z2 } = constraint.range;
    const width = x2 - x1;
    const depth = z2 - z1;
    const height = 0.08;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, depth),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.22, roughness: 0.5 }),
    );
    mesh.position.set((x1 + x2) / 2, constraint.reference_beam_bottom_y ?? 2.65, (z1 + z2) / 2);
    mesh.name = `hvac:${planId}:reference:${constraint.id}`;
    mesh.userData = {
      type: 'hvac_reference_constraint', objectId: mesh.name,
      name: constraint.id, reason: constraint.reason, source: constraint.source, uncertainty: `±${Math.round(constraint.uncertainty_m * 1000)}mm`,
      not_for_construction: constraint.not_for_construction, status: constraint.status,
      risk: constraint.risk, surveyConfirmation: constraint.survey_confirmation,
      range: constraint.range, reference_beam_bottom_y: constraint.reference_beam_bottom_y,
    };
    this.coordinationGroup.add(mesh);
  }


}
