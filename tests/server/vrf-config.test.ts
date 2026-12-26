import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load as parseYaml } from 'js-yaml';
import {
  CeilingZonesSchema,
  ElectricalPointsSchema,
  ProjectHvacFactsSchema,
  validateProjectHvacFacts,
} from '../../shared/project-render-facts-schema.js';

const electrical = ElectricalPointsSchema.parse(parseYaml(readFileSync('config/electrical.yaml', 'utf8')));
const ceiling = parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8'));
const hvac = ProjectHvacFactsSchema.parse(parseYaml(readFileSync('config/hvac.yaml', 'utf8')));



test('HVAC schema rejects invalid status, missing reasons, non-finite positions, and dangling routes', () => {
  const diagram = hvac.plans[0].diagram;
  const invalidStatus = structuredClone(hvac);
  invalidStatus.plans[0].diagram.anchors[0].status = 'draft' as never;
  assert.throws(() => ProjectHvacFactsSchema.parse(invalidStatus));

  const missingReason = structuredClone(hvac);
  delete missingReason.plans[0].diagram.anchors.find((anchor) => anchor.status === 'inferred')!.reason;
  assert.throws(() => ProjectHvacFactsSchema.parse(missingReason), /require reason/);

  const nonFinite = structuredClone(hvac);
  nonFinite.plans[0].diagram.terminals[0].position.x = Infinity;
  assert.throws(() => ProjectHvacFactsSchema.parse(nonFinite));

  const dangling = structuredClone(hvac);
  dangling.plans[0].diagram.routes[0].to = 'missing';
  assert.throws(() => validateProjectHvacFacts(dangling, { electrical, ceiling }), /unknown diagram id/);
});

test('HVAC schema accepts legacy terminals and rejects invalid condensate candidates', () => {
  const legacy = structuredClone(hvac);
  const terminal = legacy.plans[0].diagram.terminals.find((item) => item.id === 'supply_living')!;
  delete terminal.kind;
  delete terminal.confirmed;
  delete terminal.render_interior;
  delete terminal.render_coordination;
  assert.equal(ProjectHvacFactsSchema.parse(legacy).plans[0].diagram.terminals.find((item) => item.id === 'supply_living')?.kind, undefined);

  for (const field of ['confirmed', 'render_interior', 'render_coordination'] as const) {
    const invalid = structuredClone(hvac);
    const candidate = invalid.plans[0].diagram.terminals.find((item) => item.kind === 'condensate_drain_candidate')!;
    candidate[field] = field === 'render_coordination' ? false : true;
    assert.throws(() => ProjectHvacFactsSchema.parse(invalid), new RegExp(field));
  }

  const wrongSystem = structuredClone(hvac);
  const wrongCandidate = wrongSystem.plans[0].diagram.terminals.find((item) => item.kind === 'condensate_drain_candidate')!;
  wrongCandidate.system = 'access';
  assert.throws(() => ProjectHvacFactsSchema.parse(wrongSystem), /must use condensate system/);
});

test('HVAC semantic validation rejects duplicate ids and condensate candidates other than pending terminals', () => {
  const duplicate = structuredClone(hvac);
  duplicate.plans[0].diagram.terminals[0].id = duplicate.plans[0].diagram.anchors[0].id;
  assert.throws(() => validateProjectHvacFacts(duplicate, { electrical, ceiling }), /Duplicate HVAC diagram id/);

  const invalidSink = structuredClone(hvac);
  // 须挑无 topology_role 的候选路由做夹具：第一条 condensate 路由是 branch，校验会按 role 分流报 junction anchor 文案（行为正确、更精确）
  // 2026-12-09 冷凝水候选重整：旧 condensate_master_candidate_route 已删，改用现存的
  // condensate_dining_candidate_route（同为无 topology_role 的候选示意路线）。
  invalidSink.plans[0].diagram.routes.find((route) => route.id === 'condensate_dining_candidate_route')!.to = 'indoor_living';
  assert.throws(() => validateProjectHvacFacts(invalidSink, { electrical, ceiling }), /must end at a pending condensate drain candidate/);
});
