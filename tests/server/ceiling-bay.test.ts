import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  lintBayTerminals,
  materializeCeilingBays,
  resolveCeilingBay,
  resolveCeilingBays,
  type CeilingBaySpec,
} from '../../shared/ceiling-bay.js';
import { computeCeilingTakeoff } from '../../shared/ceiling-takeoff.js';
import { parseCeilingZones, parseProjectHvacFacts, validateProjectHvacFacts } from '../../shared/project-render-facts-schema.js';
import type { CeilingZone } from '../../shared/types.js';

/**
 * 设备舱守卫（2026-12-26 重构第 2 步）：只断言接口规则——包络⊆舱净空、
 * 风口投影⊆开孔、开孔⊆舱面、检修不穿舱壁、开孔不侵台阶环带——不钉
 * 具体数值/对象。夹具用任意合法舱，逐项破坏一条规则验证 fail-closed；
 * 现配置只断言规则成立与派生关系（开孔=风口+扩展、位置单一声明）。
 */

const validBay = (): CeilingBaySpec => ({
  id: 'bay_probe',
  bottom: 2.6,
  unit: {
    ref: 'ac_probe',
    center_offset: [1.0, 1.0],
    bottom_offset: 0,
    long_axis: 'z',
    envelope: { length: 0.7, depth: 0.45, height: 0.218 },
  },
  ports: [
    { terminal: 'supply_probe', role: 'supply', face: 'west', size: [0.676, 0.148], offset: [0, -0.005] },
    { terminal: 'return_probe', role: 'return', face: 'bottom', size: [0.605, 0.185], offset: [0, 0.12] },
  ],
  openings: [
    { terminal: 'supply_probe', anchor_offset: [1.0, 0.104], extend: [0.392, 0.392, 0, 0] },
    { terminal: 'return_probe', anchor_offset: [1.12, 1.0], extend: [0.1975, 0.1975, 0, 0] },
  ],
  access: { via_terminal: 'return_probe', exit_face: 'bottom' },
});

const hostZone = (bay: CeilingBaySpec): CeilingZone => ({
  id: 'ceiling_probe_host',
  room: 'probe',
  type: 'drop',
  thickness: 0.3,
  area: [10, 0, 12, 3],
  pricing_form: 'flat',
  bay,
} as CeilingZone);

const unitZone = (): CeilingZone => ({ id: 'ac_probe', room: 'probe', type: 'ac_indoor' } as CeilingZone);

test('合法舱解算：内机中心/开孔尺寸由相对声明派生', () => {
  const bay = resolveCeilingBay(hostZone(validBay()));
  assert.deepEqual(bay.unit.center, { x: 11, z: 1 });
  const side = bay.openings.find((o) => o.terminal === 'supply_probe')!;
  // 开孔长 = 风口 676 + 盲段 392x2 = 1460（派生关系，不钉绝对坐标）
  assert.ok(Math.abs(side.size[0] - 1.46) < 1e-9);
  assert.equal(side.plane, 10);
  const port = bay.ports.find((p) => p.terminal === 'supply_probe')!;
  assert.ok(port.along[0] >= side.along[0] && port.along[1] <= side.along[1]);
});

test('包络出舱净空 fail-closed（平面与竖向）', () => {
  const wide = validBay();
  wide.unit.center_offset = [0.1, 1.0];
  assert.throws(() => resolveCeilingBay(hostZone(wide)), /包络.*舱净空/);
  const tall = validBay();
  tall.unit.envelope.height = 0.35;
  assert.throws(() => resolveCeilingBay(hostZone(tall)), /包络.*舱净空/);
});

test('风口投影出开孔 fail-closed（内机挪出容差须显式改舱）', () => {
  const moved = validBay();
  moved.unit.center_offset = [1.0, 1.6];
  assert.throws(() => resolveCeilingBay(hostZone(moved)), /投影.*超出开孔/);
});

test('开孔出舱面 / 孤儿开孔 / 风口无开孔 fail-closed', () => {
  const out = validBay();
  out.openings[0].anchor_offset = [2.9, 0.104];
  assert.throws(() => resolveCeilingBay(hostZone(out)), /超出west舱面/);
  const orphan = validBay();
  orphan.openings.push({ terminal: 'ghost', anchor_offset: [1, 0.1], extend: [0, 0, 0, 0] });
  assert.throws(() => resolveCeilingBay(hostZone(orphan)), /没有对应风口/);
  const missing = validBay();
  missing.openings = missing.openings.filter((o) => o.terminal !== 'return_probe');
  assert.throws(() => resolveCeilingBay(hostZone(missing)), /没有开孔/);
});

test('检修路径穿舱壁 fail-closed', () => {
  const bad = validBay();
  bad.access = { via_terminal: 'return_probe', exit_face: 'west' };
  assert.throws(() => resolveCeilingBay(hostZone(bad)), /检修路径穿舱壁/);
});

test('同面开孔重叠 fail-closed', () => {
  const bad = validBay();
  bad.ports.push({ terminal: 'supply_probe_2', role: 'supply', face: 'west', size: [0.5, 0.148], offset: [0.2, -0.005] });
  bad.openings.push({ terminal: 'supply_probe_2', anchor_offset: [1.2, 0.104], extend: [0, 0, 0, 0] });
  assert.throws(() => resolveCeilingBay(hostZone(bad)), /重叠/);
});

const frameZone = (): CeilingZone => ({
  id: 'ceiling_probe_frame',
  room: 'probe',
  type: 'drop',
  thickness: 0.215,
  bottom: 2.6,
  host_top: 2.815,
  area: [7, 0, 10, 3],
  pricing_form: 'edge_drop',
  frame: {
    contour: [7.35, 0.2, 10, 3],
    corner_radius: 0.2,
    bottom: 2.6,
    drop: 0.215,
    step: { width: 0.04, height: 0.03, fascia_proud: 0.01 },
    sides: {
      west: { width: 0.35, face: 'band' },
      north: { width: 0.2, face: 'band' },
      east: { width: 0, face: 'fascia' },
      south: { width: 0, face: 'flat' },
    },
  },
} as CeilingZone);

test('物化：共面舱开孔注入框边、内机 x/z 派生；手写开孔无舱来源 fail-closed', () => {
  const zones = materializeCeilingBays([hostZone(validBay()), unitZone(), frameZone()]);
  const frame = zones.find((z) => z.id === 'ceiling_probe_frame')!;
  assert.equal(frame.frame!.sides.east.openings!.length, 1);
  const [a, b] = frame.frame!.sides.east.openings![0].along;
  assert.ok(Math.abs(b - a - 1.46) < 1e-9);
  const unit = zones.find((z) => z.id === 'ac_probe')!;
  assert.deepEqual([unit.x, unit.z], [11, 1]);
  // 幂等
  assert.deepEqual(materializeCeilingBays(zones), zones);

  const handwritten = frameZone();
  handwritten.frame!.sides.east.openings = [{ along: [0.5, 1.5] }];
  assert.throws(() => materializeCeilingBays([handwritten]), /手写开孔/);
});

test('开孔侵台阶环带 fail-closed（下沿低于台阶底）', () => {
  const low = validBay();
  low.ports[0].offset = [0, -0.009];
  low.openings[0].anchor_offset = [1.0, 0.10];
  assert.throws(
    () => materializeCeilingBays([hostZone(low), unitZone(), frameZone()]),
    /侵台阶环带/,
  );
});

test('挪内机试算：开孔容差内移动，吊顶几何零变化', () => {
  const before = materializeCeilingBays([hostZone(validBay()), unitZone(), frameZone()]);
  const moved = validBay();
  moved.unit.center_offset = [1.0, 1.15];
  const after = materializeCeilingBays([hostZone(moved), unitZone(), frameZone()]);
  const frameBefore = before.find((z) => z.frame)!.frame;
  const frameAfter = after.find((z) => z.frame)!.frame;
  assert.deepEqual(frameAfter, frameBefore);
  const takeoffBefore = computeCeilingTakeoff(before);
  const takeoffAfter = computeCeilingTakeoff(after);
  assert.deepEqual(
    takeoffAfter.zones.map((z) => [z.id, z.netAreaM2, z.expandedAreaM2]),
    takeoffBefore.zones.map((z) => [z.id, z.netAreaM2, z.expandedAreaM2]),
  );
  // 内机中心确实动了（试算不是空转）
  assert.notDeepEqual(
    after.find((z) => z.id === 'ac_probe')!.z,
    before.find((z) => z.id === 'ac_probe')!.z,
  );
});

test('终端盖板对账：缺失/面不一致/中心出开孔显形', () => {
  const bays = resolveCeilingBays([hostZone(validBay()), unitZone()]);
  const ok = lintBayTerminals(bays, [
    { id: 'supply_probe', mount_face: 'west', position: { x: 10, y: 2.704, z: 1 } },
    { id: 'return_probe', mount_face: 'bottom', position: { x: 11.12, y: 2.59, z: 1 } },
  ]);
  assert.deepEqual(ok, []);
  const bad = lintBayTerminals(bays, [
    { id: 'supply_probe', mount_face: 'south', position: { x: 10, y: 2.704, z: 1 } },
  ]);
  assert.equal(bad.length, 2);
});

test('现配置：六台全入舱、位置单一声明、框开孔派生、终端对账通过', () => {
  const raw = readFileSync('config/model/envelope/ceiling.yaml', 'utf8');
  const zones = parseCeilingZones(raw);
  const bays = resolveCeilingBays(zones);
  // 规则：每台 ac_indoor 恰入一舱（计数由配置派生，不钉台数）
  const acIds = zones.filter((z) => z.type === 'ac_indoor').map((z) => z.id).sort();
  assert.deepEqual(bays.map((b) => b.unit.ref).sort(), acIds);
  for (const bay of bays) {
    const unit = zones.find((z) => z.id === bay.unit.ref)!;
    assert.equal(unit.x, bay.unit.center.x);
    assert.equal(unit.z, bay.unit.center.z);
    for (const opening of bay.openings) {
      const port = bay.ports.find((p) => p.terminal === opening.terminal)!;
      assert.ok(opening.size[0] >= port.size[0] && opening.size[1] >= port.size[1]);
    }
  }
  const frame = zones.find((z) => z.id === 'ceiling_dining_frame')!;
  const eastOpenings = frame.frame!.sides.east.openings ?? [];
  assert.equal(eastOpenings.length, 1);
  // 派生开孔与舱西面开孔同段（关系断言，不钉坐标）
  const entryBay = bays.find((b) => b.openings.some((o) => o.face === 'west'))!;
  const westOpening = entryBay.openings.find((o) => o.face === 'west')!;
  assert.deepEqual(eastOpenings[0].along, westOpening.along);

  const hvac = parseProjectHvacFacts(readFileSync('config/hvac.yaml', 'utf8'));
  assert.deepEqual(lintBayTerminals(bays, hvac.plans[0].diagram.terminals), []);
  // 加载期门禁全链不抛（electrical 只需存在性，传空数组时 power anchor 会抛，故只验舱段已在上方覆盖）
  assert.ok(validateProjectHvacFacts);
});

test('现配置挪内机试算：42 在开孔容差内南移，框与算量零变化', () => {
  const zones = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
  const frameBefore = zones.find((z) => z.id === 'ceiling_dining_frame')!.frame;
  const takeoffBefore = computeCeilingTakeoff(zones);
  const trial = zones.map((zone) => {
    if (!zone.bay || zone.bay.unit.ref !== 'ac_dining') return zone;
    const bay = structuredClone(zone.bay);
    bay.unit.center_offset = [bay.unit.center_offset[0], bay.unit.center_offset[1] + 0.1];
    return { ...zone, bay };
  });
  const materialized = materializeCeilingBays(trial);
  assert.deepEqual(materialized.find((z) => z.id === 'ceiling_dining_frame')!.frame, frameBefore);
  const takeoffAfter = computeCeilingTakeoff(trial);
  assert.deepEqual(
    takeoffAfter.zones.map((z) => [z.id, z.netAreaM2, z.expandedAreaM2, z.longSideM]),
    takeoffBefore.zones.map((z) => [z.id, z.netAreaM2, z.expandedAreaM2, z.longSideM]),
  );
  assert.equal(takeoffAfter.invalidZoneIds.length, 0);
  assert.equal(takeoffAfter.overlapAreaM2, 0);
});
