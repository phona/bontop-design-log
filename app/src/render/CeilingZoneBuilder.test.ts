import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildCeilingZone } from './CeilingZoneBuilder.js';

const dropZone = {
  id: 'ceiling_main_corridor',
  room: 'living_dining',
  type: 'drop',
  thickness: 0.30,
  area: [4.20, 4.30, 7.20, 5.55] as [number, number, number, number],
};

/** 取板面材质色的 6 位小写 hex（three 各版 getHexString 是否带 # 不一，这里归一）。 */
const slabMat = (g: THREE.Group): THREE.MeshStandardMaterial =>
  (g.children.find((c) => c.userData.part === 'slab') as THREE.Mesh).material as THREE.MeshStandardMaterial;
const hexOf = (mat: THREE.MeshStandardMaterial): string => mat.color.getHexString().replace('#', '').toLowerCase();

describe('buildCeilingZone', () => {
  it('drop: top slab at ceilingHeight - thickness + 0.002, centered, with 4 skirts', () => {
    const g = buildCeilingZone(dropZone)!;
    expect(g).not.toBeNull();
    const slabs = g.children.filter(
      (c) => (c as THREE.Mesh).userData.part === 'slab',
    ) as THREE.Mesh[];
    expect(slabs).toHaveLength(1);
    expect(slabs[0].position.y).toBeCloseTo(2.502, 5);
    expect(slabs[0].position.x).toBeCloseTo(5.70, 5);
    expect(slabs[0].position.z).toBeCloseTo(4.925, 5);
    const skirts = g.children.filter((c) => c.userData.part === 'skirt');
    expect(skirts).toHaveLength(4);
  });

  it('arc_strip vertical: fascia arc band is a cylindrical vertical strip, invalid orientation fails closed', () => {
    const g = buildCeilingZone({
      ...dropZone, id: 'arc-v', area: [10.786, 1.5525, 10.986, 1.7525], thickness: 0.03, bottom: 2.63, host_top: 2.66,
      arc_strip: { center: [10.786, 1.7525], inner_radius: 0.19, outer_radius: 0.20, start_deg: -90, end_deg: 0, orientation: 'vertical' },
    })!;
    expect(g).not.toBeNull();
    const band = g.children.find((child) => child.userData.part === 'vertical-arc-band');
    expect(band).toBeDefined();
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g);
    expect(box.min.y).toBeCloseTo(2.63, 3);
    expect(box.max.y).toBeCloseTo(2.66, 3);
    expect(box.max.x).toBeCloseTo(10.986, 3);
    expect(box.min.z).toBeCloseTo(1.5525, 3);
    const bad = { ...dropZone, id: 'arc-v', area: [10.786, 1.5525, 10.986, 1.7525] as [number, number, number, number], thickness: 0.03 };
    expect(buildCeilingZone({ ...bad, arc_strip: { center: [10.786, 1.7525], inner_radius: 0.19, outer_radius: 0.20, start_deg: -90, end_deg: 0, orientation: 'diagonal' as never } })).toBeNull();
  });

  it('aluminum_buckle: metalness 0.3', () => {
    const g = buildCeilingZone({ ...dropZone, id: 'ceiling_kitchen', type: 'aluminum_buckle', thickness: 0.15 })!;
    const slab = g.children.find((c) => c.userData.part === 'slab') as THREE.Mesh;
    expect((slab.material as THREE.MeshStandardMaterial).metalness).toBeCloseTo(0.3);
    expect(slab.position.y).toBeCloseTo(2.652, 5);
  });

  it('aluminum_buckle: declared finish drives slab color and gloss (哑光白, 2026-12-05)', () => {
    const g = buildCeilingZone({
      ...dropZone,
      id: 'ceiling_kitchen',
      type: 'aluminum_buckle',
      thickness: 0.15,
      buckle_panel: { module: 0.30, color: '#f2f2ef', gloss: 'matte' },
    })!;
    const slab = g.children.find((c) => c.userData.part === 'slab') as THREE.Mesh;
    const mat = slab.material as THREE.MeshStandardMaterial;
    expect(hexOf(mat)).toBe('f2f2ef');
    expect(mat.roughness).toBeCloseTo(0.85);
    expect(mat.metalness).toBeCloseTo(0.08);
  });

  it('aluminum_buckle: placeholder finish is the fallback, and the finish never leaks onto gypsum', () => {
    // 未声明饰面：保持原占位值（渲染默认，不是决定）。
    const undeclared = slabMat(buildCeilingZone({ ...dropZone, id: 'ceiling_kitchen', type: 'aluminum_buckle', thickness: 0.15, buckle_panel: { module: 0.3 } })!);
    expect(hexOf(undeclared)).toBe('eceff1');
    expect(undeclared.roughness).toBeCloseTo(0.6);

    // 非法 color 不进 THREE.Color（会警告并落成白板），回退占位色；合法 gloss 照常生效。
    const badColor = slabMat(buildCeilingZone({ ...dropZone, id: 'ceiling_kitchen', type: 'aluminum_buckle', thickness: 0.15, buckle_panel: { module: 0.3, color: 'not-a-color', gloss: 'matte' } })!);
    expect(hexOf(badColor)).toBe('eceff1');
    expect(badColor.roughness).toBeCloseTo(0.85);

    // buckle_panel 挂在石膏板分区上不生效：石膏板保持自己的占位色与粗糙度。
    const onDrop = slabMat(buildCeilingZone({ ...dropZone, buckle_panel: { module: 0.3, color: '#f2f2ef', gloss: 'matte' } })!);
    expect(hexOf(onDrop)).toBe('f5f5f5');
    expect(onDrop.roughness).toBeCloseTo(0.9);
  });

  it('rounded drop: uses the declared corner radius and omits square skirts', () => {
    const g = buildCeilingZone({ ...dropZone, id: 'ceiling_master_ac', area: [2.925, 4.55, 4.20, 5.60], thickness: 0.30, corner_radius: 0.10, inspection_layer: 'pipe-chase', inspection_opacity: 0.18 })!;
    expect(g.userData.cornerRadius).toBeCloseTo(0.10, 5);
    expect(g.children.filter((child) => child.userData.part === 'slab')).toHaveLength(1);
    expect(g.children.filter((child) => child.userData.part === 'rounded-perimeter')).toHaveLength(1);
    expect(g.children.filter((child) => child.userData.part === 'skirt')).toHaveLength(0);
    const slab = g.children.find((child) => child.userData.part === 'slab') as THREE.Mesh;
    expect(slab.position.y).toBeCloseTo(2.502, 5);
    expect(slab.userData.ceilingPersistent).toBe(true);
    expect(g.children.every((child) => child.userData.inspectionLayer === 'pipe-chase' && child.userData.inspectionOpacity === 0.18)).toBe(true);
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g);
    expect(box.min.x).toBeCloseTo(2.925, 5);
    expect(box.max.x).toBeCloseTo(4.20, 5);
    expect(box.min.z).toBeCloseTo(4.55, 5);
    expect(box.max.z).toBeCloseTo(5.60, 5);
  });

  it('rounded drop: solid extrusion fills the underside center instead of a hollow perimeter ring', () => {
    const g = buildCeilingZone({
      ...dropZone,
      id: 'ceiling_living',
      area: [7.20, 4.30, 13.40, 5.20],
      thickness: 0.30,
      corner_radius: 0.10,
    })!;
    const slab = g.children.find((child) => child.userData.part === 'slab') as THREE.Mesh;
    const solid = g.children.find((child) => child.userData.part === 'rounded-perimeter') as THREE.Mesh;
    const shape = (solid.geometry as THREE.ExtrudeGeometry).parameters.shapes as THREE.Shape;

    expect(slab.visible).toBe(false);
    expect(shape.holes).toHaveLength(0);
    g.updateMatrixWorld(true);
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(10.30, 2.49, 4.75),
      new THREE.Vector3(0, 1, 0),
    );
    const centerHits = raycaster.intersectObject(solid, false);
    expect(centerHits.length).toBeGreaterThan(0);
    expect(centerHits[0].point.y).toBeCloseTo(2.502, 5);
  });

  it('corner_radii: only the declared corners are rounded; butt/coplanar corners stay square', () => {
    // area 3.0×3.0 centred on (1.5,1.5) → local half extents ±1.5. The shape is built in
    // local XY and rotated -90° about X, so local (+1.5,-1.5) is the world SE corner and
    // local (-1.5,+1.5) the world NW corner.
    const g = buildCeilingZone({ ...dropZone, id: 'ceiling_dining_west_band', area: [0.0, 0.0, 3.0, 3.0], thickness: 0.30, corner_radii: { se: 0.10 } })!;
    expect(g.userData.cornerRadius).toBeUndefined();
    expect(g.userData.cornerRadii).toMatchObject({ nw: 0, ne: 0, se: 0.1, sw: 0 });
    const slab = g.children.find((child) => child.userData.part === 'slab') as THREE.Mesh;
    const outline = new Set<string>();
    const position = slab.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      outline.add(`${position.getX(i).toFixed(4)},${position.getY(i).toFixed(4)}`);
    }
    // rounded SE: the sharp corner vertex is gone, both tangent points exist
    expect(outline.has('1.5000,-1.5000')).toBe(false);
    expect(outline.has('1.4000,-1.5000')).toBe(true);
    expect(outline.has('1.5000,-1.4000')).toBe(true);
    // square NW / NE / SW corners keep their sharp vertex
    expect(outline.has('-1.5000,1.5000')).toBe(true);
    expect(outline.has('1.5000,1.5000')).toBe(true);
    expect(outline.has('-1.5000,-1.5000')).toBe(true);
    expect(g.children.filter((child) => child.userData.part === 'rounded-perimeter')).toHaveLength(1);
    expect(g.children.filter((child) => child.userData.part === 'skirt')).toHaveLength(0);
  });

  it('corner_radii entry overrides corner_radius (0 turns that corner back to square)', () => {
    const g = buildCeilingZone({ ...dropZone, id: 'zone', area: [0.0, 0.0, 3.0, 3.0], thickness: 0.30, corner_radius: 0.10, corner_radii: { nw: 0 } })!;
    expect(g.userData.cornerRadii).toMatchObject({ nw: 0, ne: 0.1, se: 0.1, sw: 0.1 });
    expect(g.userData.cornerRadius).toBeUndefined();
  });

  it('returns null when a declared corner radius exceeds half of the smaller area side', () => {
    expect(buildCeilingZone({ ...dropZone, id: 'zone', area: [0.0, 0.0, 3.0, 0.4], thickness: 0.30, corner_radii: { se: 0.30 } })).toBeNull();
    expect(buildCeilingZone({ ...dropZone, id: 'zone', area: [0.0, 0.0, 3.0, 0.4], thickness: 0.30, corner_radius: 0.30 })).toBeNull();
  });

  it('aluminum_buckle: buckle_panel adds module seams just below the slab face', () => {
    const g = buildCeilingZone({ ...dropZone, id: 'ceiling_kitchen', type: 'aluminum_buckle', thickness: 0.15, area: [7.20, 0.00, 10.80, 2.40], buckle_panel: { module: 0.30 } })!;
    const seams = g.children.filter((child) => child.userData.part === 'buckle-seam') as THREE.Mesh[];
    // 3.60/0.30 = 12 cells → 11 vertical seams; 2.40/0.30 = 8 cells → 7 horizontal seams
    expect(seams).toHaveLength(18);
    const slab = g.children.find((child) => child.userData.part === 'slab') as THREE.Mesh;
    expect(slab.position.y).toBeCloseTo(2.652, 5);
    for (const seam of seams) {
      // seams sit 1.5–3.5 mm below the slab face (visible from below, no z-fighting)
      expect(seam.position.y + 0.001).toBeLessThan(slab.position.y - 0.001);
      expect(seam.position.y - 0.001).toBeGreaterThan(slab.position.y - 0.004);
    }
    const vertical = seams.filter((seam) => {
      const geometry = seam.geometry as THREE.BoxGeometry;
      return geometry.parameters.width < geometry.parameters.depth;
    });
    const horizontal = seams.filter((seam) => {
      const geometry = seam.geometry as THREE.BoxGeometry;
      return geometry.parameters.depth < geometry.parameters.width;
    });
    expect(vertical).toHaveLength(11);
    expect(horizontal).toHaveLength(7);
    expect(vertical[0].position.x).toBeCloseTo(7.50, 5);
    expect(horizontal[0].position.z).toBeCloseTo(0.30, 5);
  });

  /** World-space outline points of a zone's slab (slab is rotated -90° about X). */
  const outlineOf = (g: THREE.Group): Set<string> => {
    g.updateMatrixWorld(true);
    const slab = g.children.find((child) => child.userData.part === 'slab') as THREE.Mesh;
    const position = slab.geometry.getAttribute('position');
    const points = new Set<string>();
    for (let i = 0; i < position.count; i++) {
      points.add(`${(position.getX(i) + slab.position.x).toFixed(3)},${(slab.position.z - position.getY(i)).toFixed(3)}`);
    }
    return points;
  };

  it('concave_fillets: adds material past the reentrant corner and keeps convex rounds', () => {
    // 餐厅西带：NW 阳角 R150 + SE 阴角 R150（西带东 bulkhead 折向设备带北立面）
    const g = buildCeilingZone({ ...dropZone, id: 'ceiling_dining_west_band', area: [7.20, 2.40, 7.70, 4.30], thickness: 0.30, corner_radii: { nw: 0.15 }, concave_fillets: { se: 0.15 } })!;
    expect(g.userData.concaveRadii).toMatchObject({ se: 0.15 });
    expect(g.userData.cornerRadii).toMatchObject({ nw: 0.15 });
    const outline = outlineOf(g);
    // NW convex round: the sharp corner vertex is gone
    expect(outline.has('7.200,2.400')).toBe(false);
    // NE / SW stay square
    expect(outline.has('7.700,2.400')).toBe(true);
    expect(outline.has('7.200,4.300')).toBe(true);
    // SE concave fillet: tangent points lie R past the corner on both edges
    expect(outline.has('7.850,4.300')).toBe(true);
    expect(outline.has('7.700,4.150')).toBe(true);
    // and the arc bulges back toward the corner (samples between the tangent points)
    const arc = [...outline].filter((point) => point.startsWith('7.7') || point.startsWith('7.8')).filter((point) => !['7.700,2.400', '7.700,4.150', '7.850,4.300'].includes(point));
    expect(arc.length).toBeGreaterThan(4);
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g);
    expect(box.max.x).toBeCloseTo(7.85, 5);
    expect(box.max.z).toBeCloseTo(4.30, 5);
    expect(g.children.filter((child) => child.userData.part === 'rounded-perimeter')).toHaveLength(1);
    expect(g.children.filter((child) => child.userData.part === 'skirt')).toHaveLength(0);
  });

  it('concave_fillets: north band elbow SW + convex SE stay orthogonal elsewhere', () => {
    const g = buildCeilingZone({ ...dropZone, id: 'ceiling_dining_north_band', area: [7.70, 2.40, 10.80, 3.00], thickness: 0.30, corner_radii: { se: 0.15 }, concave_fillets: { sw: 0.15 } })!;
    const outline = outlineOf(g);
    expect(outline.has('7.700,2.400')).toBe(true);   // NW square
    expect(outline.has('10.800,2.400')).toBe(true);  // NE square
    expect(outline.has('10.800,3.000')).toBe(false); // SE convex round
    expect(outline.has('7.700,3.150')).toBe(true);   // SW fillet tangent on the west edge
    expect(outline.has('7.850,3.000')).toBe(true);   // SW fillet tangent on the south edge
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g);
    expect(box.max.z).toBeCloseTo(3.15, 5);
  });

  it('concave_fillets: rejects oversized, edge-budget-breaking and double-declared corners', () => {
    const base = { ...dropZone, id: 'zone', area: [7.20, 2.40, 7.70, 4.30] as [number, number, number, number], thickness: 0.30 };
    // 凹弧只吃一条邻边（默认出边/镜像入边，另一切点角外延伸）：se 0.40 吃东长边 1.9m 合法
    // （2026-12-24 双眼皮窄 ledge 条 40mm 宽挂 R160 即此口径），超过长边才拒。
    expect(buildCeilingZone({ ...base, concave_fillets: { se: 0.40 } })).not.toBeNull();
    expect(buildCeilingZone({ ...base, concave_fillets: { se: 2.0 } })).toBeNull();           // > longer side / east edge budget
    expect(buildCeilingZone({ ...base, corner_radii: { se: 0.10 }, concave_fillets: { se: 0.15 } })).toBeNull(); // same corner twice
    // 南边 0.5m：sw 默认吃南边 0.3 + se 镜像吃南边 0.3 → 超出边长
    expect(buildCeilingZone({ ...base, concave_fillets: { sw: 0.3, se: 0.3 }, concave_fillets_open: { se: 'sw' } })).toBeNull();
    expect(buildCeilingZone({ ...base, concave_fillets: { se: -0.1 } })).toBeNull();
  });

  it('concave_fillets: extension beyond the footprint extent on its axis is rejected (rule, not entity)', () => {
    // 窄条挂大半径：外延超过实体在外延轴向的自身尺度 → 不是角部处理，须改 arc_strip。
    const strip = { ...dropZone, id: 'strip', area: [10.976, 1.5625, 10.986, 2.65] as [number, number, number, number], thickness: 0.03 };
    expect(buildCeilingZone({ ...strip, concave_fillets: { nw: 0.19 } })).toBeNull();
    // 同半径挂在外延轴向尺度足够的带体上合法。
    const band = { ...dropZone, id: 'band', area: [10.60, 1.5625, 10.986, 2.65] as [number, number, number, number], thickness: 0.03 };
    expect(buildCeilingZone({ ...band, concave_fillets: { nw: 0.19 } })).not.toBeNull();
    // 镜像凹弧同理（外延轴换到出边方向）。
    expect(buildCeilingZone({ ...strip, area: [10.976, 4.11, 10.986, 4.29], concave_fillets: { sw: 0.19 }, concave_fillets_open: { sw: 'nw' } })).toBeNull();
  });

  it('arc_strip: annular sector renders within its bounding box; invalid declarations fail closed', () => {
    const g = buildCeilingZone({
      ...dropZone, id: 'arc', area: [10.786, 1.5525, 10.986, 1.7525], thickness: 0.03,
      arc_strip: { center: [10.786, 1.7525], inner_radius: 0.19, outer_radius: 0.20, start_deg: -90, end_deg: 0 },
    })!;
    expect(g).not.toBeNull();
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g);
    expect(box.min.x).toBeCloseTo(10.786, 3);
    expect(box.max.x).toBeCloseTo(10.986, 3);
    expect(box.min.z).toBeCloseTo(1.5525, 3);
    expect(box.max.z).toBeCloseTo(1.7525, 3);
    const bad = { ...dropZone, id: 'arc', area: [10.786, 1.5525, 10.986, 1.7525] as [number, number, number, number], thickness: 0.03 };
    expect(buildCeilingZone({ ...bad, arc_strip: { center: [10.786, 1.7525], inner_radius: 0.20, outer_radius: 0.19, start_deg: -90, end_deg: 0 } })).toBeNull();
    expect(buildCeilingZone({ ...bad, arc_strip: { center: [10.786, 1.7525], inner_radius: 0.19, outer_radius: 0.20, start_deg: 0, end_deg: -90 } })).toBeNull();
    expect(buildCeilingZone({ ...bad, concave_fillets: { nw: 0.1 }, arc_strip: { center: [10.786, 1.7525], inner_radius: 0.19, outer_radius: 0.20, start_deg: -90, end_deg: 0 } })).toBeNull();
  });

  it('aluminum_buckle: seams only with buckle_panel on a square footprint', () => {
    const noPanel = buildCeilingZone({ ...dropZone, id: 'ceiling_kitchen', type: 'aluminum_buckle', thickness: 0.15, area: [7.20, 0.00, 10.80, 2.40] })!;
    expect(noPanel.children.filter((child) => child.userData.part === 'buckle-seam')).toHaveLength(0);
    const rounded = buildCeilingZone({ ...dropZone, id: 'zone', type: 'aluminum_buckle', thickness: 0.15, area: [7.20, 0.00, 10.80, 2.40], corner_radius: 0.10, buckle_panel: { module: 0.30 } })!;
    expect(rounded.children.filter((child) => child.userData.part === 'buckle-seam')).toHaveLength(0);
    const badModule = buildCeilingZone({ ...dropZone, id: 'zone', type: 'aluminum_buckle', thickness: 0.15, area: [7.20, 0.00, 10.80, 2.40], buckle_panel: { module: 0.01 } })!;
    expect(badModule.children.filter((child) => child.userData.part === 'buckle-seam')).toHaveLength(0);
  });

  it('userData on group carries ceiling_zone identity', () => {
    const g = buildCeilingZone(dropZone)!;
    expect(g.userData).toMatchObject({
      type: 'ceiling_zone',
      objectId: 'ceiling_main_corridor',
      roomId: 'living_dining',
    });
  });

  it('returns null for ac_indoor / none / missing area / missing thickness', () => {
    expect(buildCeilingZone({ ...dropZone, type: 'ac_indoor' })).toBeNull();
    expect(buildCeilingZone({ ...dropZone, type: 'none' })).toBeNull();
    expect(buildCeilingZone({ ...dropZone, area: undefined })).toBeNull();
    expect(buildCeilingZone({ ...dropZone, thickness: undefined })).toBeNull();
    expect(buildCeilingZone({ ...dropZone, type: 'future_unknown' })).toBeNull();
  });

  it('slab UV 标定为米制（w×d），将来贴铝扣板纹理不返工', () => {
    const g = buildCeilingZone(dropZone)!;
    const slab = g.children.find((c) => c.userData.part === 'slab') as THREE.Mesh;
    const uv = slab.geometry.getAttribute('uv');
    let maxU = -Infinity, maxV = -Infinity;
    for (let i = 0; i < uv.count; i++) {
      maxU = Math.max(maxU, uv.getX(i));
      maxV = Math.max(maxV, uv.getY(i));
    }
    expect(maxU).toBeCloseTo(3.0, 5); // w = 7.20 - 4.20
    expect(maxV).toBeCloseTo(1.25, 5); // d = 5.55 - 4.30
  });

  it('skirt UV 标定为米制（len×skirtH）', () => {
    const g = buildCeilingZone(dropZone)!;
    const skirts = g.children.filter((c) => c.userData.part === 'skirt') as THREE.Mesh[];
    const longSkirt = skirts.find((s) => Math.abs(s.rotation.y) < 0.01)!;
    const uv = longSkirt.geometry.getAttribute('uv');
    let maxU = -Infinity, maxV = -Infinity;
    for (let i = 0; i < uv.count; i++) {
      maxU = Math.max(maxU, uv.getX(i));
      maxV = Math.max(maxV, uv.getY(i));
    }
    expect(maxU).toBeCloseTo(3.0, 5); // len = w
    expect(maxV).toBeCloseTo(0.3, 5); // skirtH = thickness
  });

  it('skirts are inset inside the footprint to avoid z-fighting at shared edges', () => {
    const g = buildCeilingZone(dropZone)!;
    const skirts = g.children.filter(
      (c) => c.userData.part === 'skirt',
    ) as THREE.Mesh[];
    expect(skirts).toHaveLength(4);
    const zSkirts = skirts.filter((s) => Math.abs(s.rotation.y) < 1e-9);
    const xSkirts = skirts.filter((s) => Math.abs(s.rotation.y) > 1e-9);
    expect(zSkirts.map((s) => s.position.z).sort((a, b) => a - b)).toEqual([
      expect.closeTo(4.31, 6),
      expect.closeTo(5.54, 6),
    ]);
    expect(xSkirts.map((s) => s.position.x).sort((a, b) => a - b)).toEqual([
      expect.closeTo(4.21, 6),
      expect.closeTo(7.19, 6),
    ]);
  });

  it('returns null when thickness <= 0', () => {
    expect(buildCeilingZone({ ...dropZone, thickness: 0 })).toBeNull();
    expect(buildCeilingZone({ ...dropZone, thickness: -0.1 })).toBeNull();
  });
});

describe('buildCeilingZone frame（框实体，2026-12-26 重构第 1 步）', () => {
  const frameZone = {
    id: 'frame_probe',
    room: 'living_dining',
    type: 'drop',
    thickness: 0.22,
    bottom: 2.60,
    host_top: 2.82,
    area: [0.65, 0.80, 4.00, 3.00] as [number, number, number, number],
    frame: {
      contour: [1.00, 1.00, 4.00, 3.00] as [number, number, number, number],
      corner_radius: 0.20,
      bottom: 2.60,
      drop: 0.22,
      step: { width: 0.04, height: 0.03, fascia_proud: 0.01 },
      sides: {
        west: { width: 0.35, face: 'band' as const },
        north: { width: 0.20, face: 'band' as const },
        east: { width: 0, face: 'fascia' as const, openings: [{ along: [1.60, 2.40] as [number, number] }] },
        south: { width: 0, face: 'flat' as const },
      },
    },
  };

  it('带体/台阶环带/fascia 线条与弧带由轮廓派生，标高与包围盒正确', () => {
    const g = buildCeilingZone(frameZone)!;
    expect(g).not.toBeNull();
    const parts = g.children.map((child) => child.userData.part);
    expect(parts).toContain('frame-band');
    expect(parts).toContain('frame-step-ring');
    expect(parts).toContain('frame-fascia-line');
    expect(parts.filter((part) => part === 'vertical-arc-band')).toHaveLength(2);
    // 2026-12-26：框实体部件不设 ceilingPersistent——与其它吊顶实体同名单管理，
    // 轨道模式默认显示、吊顶透视开关、透视类图层半透明都覆盖到它。
    expect(g.children.every((child) => child.userData.ceilingPersistent === undefined)).toBe(true);
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g);
    expect(box.min.y).toBeCloseTo(2.60, 2); // +SLAB_EPS 2mm 抗闪烁偏移（既有口径）
    expect(box.max.y).toBeCloseTo(2.82, 2);
    expect(box.min.x).toBeCloseTo(0.65, 3);
    expect(box.max.x).toBeCloseTo(4.00, 3);
    expect(box.min.z).toBeCloseTo(0.80, 3);
    expect(box.max.z).toBeCloseTo(3.00, 3);
    // 台阶环带底 = 框底 + 台阶高；fascia 线条不进开孔段（无水平搁板）
    const step = g.children.find((child) => child.userData.part === 'frame-step-ring')!;
    const stepBox = new THREE.Box3().setFromObject(step);
    expect(stepBox.min.y).toBeCloseTo(2.63, 2);
    expect(stepBox.max.x).toBeLessThan(4.00 - 0.15);
    const lines = g.children.filter((child) => child.userData.part === 'frame-fascia-line');
    for (const line of lines) {
      const lineBox = new THREE.Box3().setFromObject(line);
      expect(lineBox.min.y).toBeCloseTo(2.63, 3);
      const overlapsOpening = lineBox.max.z > 1.60 + 1e-6 && lineBox.min.z < 2.40 - 1e-6;
      expect(overlapsOpening).toBe(false);
    }
  });

  it('body 框：波浪轮廓单实体挤出，无台阶/斜板补丁，包围盒=轮廓', () => {
    const bodyZone = {
      id: 'body_probe', room: 'bedroom_se', type: 'drop',
      thickness: 0.385, bottom: 2.50, host_top: 2.885,
      area: [10, 4, 13, 5] as [number, number, number, number],
      frame: {
        form: 'body' as const,
        contour: [10, 4, 13, 5] as [number, number, number, number],
        corner_radius: 0, bottom: 2.50, drop: 0.385,
        wave: { edge: 'south' as const, from: 0, to: 0.36, start: 2.1 },
        sides: {
          west: { width: 0, face: 'fascia' as const },
          north: { width: 0, face: 'flat' as const },
          east: { width: 0, face: 'flat' as const },
          south: { width: 0, face: 'fascia' as const, openings: [{ along: [10.2, 11.15] as [number, number] }] },
        },
      },
    };
    const g = buildCeilingZone(bodyZone)!;
    expect(g).not.toBeNull();
    expect(g.children.map((child) => child.userData.part)).toEqual(['frame-body']);
    expect(g.children.every((child) => child.userData.ceilingPersistent === undefined)).toBe(true);
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g);
    expect(box.min.y).toBeCloseTo(2.50, 2);
    expect(box.max.y).toBeCloseTo(2.885, 2);
    expect(box.min.x).toBeCloseTo(10, 3);
    expect(box.max.x).toBeCloseTo(13, 3);
    expect(box.min.z).toBeCloseTo(4, 3);
    expect(box.max.z).toBeCloseTo(5, 3);
  });

  it('非法框声明 fail-closed 返回 null', () => {
    const badRadius = { ...frameZone, frame: { ...frameZone.frame, corner_radius: 2 } };
    expect(buildCeilingZone(badRadius)).toBeNull();
    const drifted = { ...frameZone, area: [0, 0, 4, 3] as [number, number, number, number] };
    expect(buildCeilingZone(drifted)).toBeNull();
  });
});
