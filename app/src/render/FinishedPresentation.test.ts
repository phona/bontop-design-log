import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  bottomTerminalRect,
  isFinishedHiddenObject,
  subtractRects,
} from './FinishedPresentation.js';
import type { HvacTerminal } from '@shared/types';

const terminal = (patch: Partial<HvacTerminal>): HvacTerminal => ({
  id: 't', status: 'inferred', system: 'supply_air',
  position: { x: 11.17, y: 2.59, z: 3.38 }, mount_face: 'bottom',
  length: 0.08, grille_height: 0.644, ...patch,
});

describe('FinishedPresentation 封板开孔几何', () => {
  it('底面风口矩形：length 为 x 向宽、grille_height 为 z 向长', () => {
    const r = bottomTerminalRect(terminal({}))!;
    expect(r.x1).toBeCloseTo(11.13, 9);
    expect(r.z1).toBeCloseTo(3.058, 9);
    expect(r.x2).toBeCloseTo(11.21, 9);
    expect(r.z2).toBeCloseTo(3.702, 9);
  });

  it('unit_panel 本体与非底面风口不作开孔（面板盒隐藏、平顶整板替代）', () => {
    expect(bottomTerminalRect(terminal({ kind: 'unit_panel' }))).toBeNull();
    expect(bottomTerminalRect(terminal({ mount_face: 'west' }))).toBeNull();
  });

  it('玄关平顶：整板减下出/回风两条格栅带，180 间隔与边距保留为实心板面', () => {
    const base = { x1: 11.06, z1: 2.0475, x2: 12.8855, z2: 4.3 };
    const holes = [
      { x1: 11.13, z1: 2.88, x2: 11.21, z2: 3.88 },
      { x1: 11.39, z1: 2.88, x2: 11.575, z2: 3.88 },
    ];
    const rects = subtractRects(base, holes);
    const area = rects.reduce((s, r) => s + (r.x2 - r.x1) * (r.z2 - r.z1), 0);
    const holeArea = holes.reduce((s, r) => s + (r.x2 - r.x1) * (r.z2 - r.z1), 0);
    expect(area).toBeCloseTo((base.x2 - base.x1) * (base.z2 - base.z1) - holeArea, 9);
    // 间隔带 x[11.21,11.39] 在格栅 z 段内必须有实心板覆盖
    expect(rects.some((r) => r.x1 <= 11.21 && r.x2 >= 11.39 && r.z1 <= 3.38 && r.z2 >= 3.38)).toBe(true);
    // 格栅带中心不得被板覆盖
    for (const cx of [11.17, 11.4825]) {
      expect(rects.some((r) => r.x1 < cx && r.x2 > cx && r.z1 < 3.38 && r.z2 > 3.38)).toBe(false);
    }
  });

  it('开孔越界/重叠不产生负面积条', () => {
    const rects = subtractRects(
      { x1: 0, z1: 0, x2: 1, z2: 1 },
      [{ x1: -1, z1: 0.4, x2: 0.6, z2: 0.6 }, { x1: 0.5, z1: 0.4, x2: 2, z2: 0.6 }],
    );
    expect(rects.every((r) => r.x2 > r.x1 && r.z2 > r.z1)).toBe(true);
    expect(rects.reduce((s, r) => s + (r.x2 - r.x1) * (r.z2 - r.z1), 0)).toBeCloseTo(0.8, 9);
  });
});

describe('FinishedPresentation 隐藏谓词', () => {
  const obj = (type?: string, extra: Record<string, unknown> = {}) => {
    const o = new THREE.Object3D();
    o.userData = { ...(type ? { type } : {}), ...extra };
    return o;
  };

  it('腔内/检视构件隐藏，实物保留', () => {
    expect(isFinishedHiddenObject(obj('hvac_unit_envelope'))).toBe(true);
    expect(isFinishedHiddenObject(obj('mep_coordination_route'))).toBe(true);
    expect(isFinishedHiddenObject(obj('annotation'))).toBe(true);
    expect(isFinishedHiddenObject(obj('demolition_region'))).toBe(true);
    expect(isFinishedHiddenObject(obj('furniture'))).toBe(false);
    expect(isFinishedHiddenObject(obj('ceiling_zone'))).toBe(false);
    expect(isFinishedHiddenObject(obj('hvac_terminal'))).toBe(false);
    expect(isFinishedHiddenObject(obj())).toBe(false);
  });

  it('内机 anchor 隐藏、外机 anchor 保留（阳台实物）', () => {
    expect(isFinishedHiddenObject(obj('hvac_equipment', { hvacKind: 'indoor' }))).toBe(true);
    expect(isFinishedHiddenObject(obj('hvac_equipment', { hvacKind: 'power' }))).toBe(true);
    expect(isFinishedHiddenObject(obj('hvac_equipment', { hvacKind: 'outdoor' }))).toBe(false);
  });

  it('Sprite/Line 一律隐藏（标签浮窗/线框）', () => {
    expect(isFinishedHiddenObject(new THREE.Sprite())).toBe(true);
    expect(isFinishedHiddenObject(new THREE.LineSegments())).toBe(true);
  });
});
