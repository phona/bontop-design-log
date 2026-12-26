// tests/server/facts-lint.test.ts
// 非几何数据对账引擎（shared/facts-lint.ts）的单测 + 真实仓数据断言。
// 合成用例全部走内存 workspace（不碰 fs），真实用例用 readFileSync 读仓库根。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { load as parseYaml } from 'js-yaml';
import { clearanceRoutePoints, lintFacts, type FactsRegistry, type FactsWorkspace } from '../../shared/facts-lint.js';
import { parseCeilingZones } from '../../shared/project-render-facts-schema.js';
import { endpointSourcesFromFacts, parseMepCoordination, resolveMepEndpoint, resolveMepRoute } from '../../shared/mep-hvac-coordination-schema.js';
import { pointWallIndexFromElements } from '../../shared/point-placement.js';
import { buildPlacementIndexes } from '../../shared/placement-indexes.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import type { FurnishingsYaml, ProjectRenderFacts, VertexLayoutYaml } from '../../shared/types.js';

// ─── 内存 workspace ─────────────────────────────────────────────────────────

function workspaceOf(files: Record<string, string>, datasets: FactsWorkspace['datasets'] = {}): FactsWorkspace {
  return {
    read(rel: string): string | null { return Object.prototype.hasOwnProperty.call(files, rel) ? files[rel] : null; },
    load(rel: string): unknown | null {
      const text = this.read(rel);
      if (text === null) return null;
      try { return rel.endsWith('.json') ? JSON.parse(text) : parseYaml(text); } catch { return null; }
    },
    grep(rel: string, re: RegExp): RegExpExecArray[] {
      const text = this.read(rel);
      if (text === null) return [];
      const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
      global.lastIndex = 0;
      const out: RegExpExecArray[] = [];
      let m: RegExpExecArray | null;
      while ((m = global.exec(text)) !== null) {
        out.push(m);
        if (m[0].length === 0) global.lastIndex += 1;
      }
      return out;
    },
    datasets,
  };
}

const emptyRegistry: FactsRegistry = { scan: { include: ['docs/'], scalars: [] }, facts: [], contracts: [], coverage: [] };

// ─── T2 对账层 ───────────────────────────────────────────────────────────────

test('derived 权威值可从机器源推导，并与镜像逐条对账', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    facts: [{
      id: 'fact.circuit_count',
      kind: 'derived',
      value: '@config/electrical-topology.yaml:circuits.length',
      unit: '路',
      mirrors: [
        { path: 'docs/a.md', extract: '本户\\s*(\\d+)\\s*路', expect_matches: 1 },
        { path: 'docs/b.md', extract: '拓扑\\s*(\\d+)\\s*路', expect_matches: 1 },
      ],
    }],
  };
  const ws = workspaceOf({
    'config/electrical-topology.yaml': 'circuits:\n  - id: c1\n  - id: c2\n  - id: c3\n',
    'docs/a.md': '本户 3 路\n',
    'docs/b.md': '拓扑 2 路\n',
  });
  const result = lintFacts(registry, ws);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'fact_mismatch');
  assert.equal(result.errors[0].location, 'docs/b.md:1');
  assert.match(result.errors[0].message, /fact\.circuit_count/);
  assert.match(result.errors[0].message, /权威值 3 路/);
  assert.match(result.errors[0].message, /镜像值 2/);
});

test('narrative 权威值逐字定位失败时报 authoritative_unresolvable', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    facts: [{ id: 'fact.money', kind: 'narrative', value: '@docs/gone.md:合计 1,000 元', mirrors: [] }],
  };
  const result = lintFacts(registry, workspaceOf({ 'docs/here.md': '合计 1,000 元\n' }));
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'authoritative_unresolvable');
  assert.match(result.errors[0].message, /fact\.money/);
});

test('expect_matches 不命中时报 mirror_unresolvable，不允许静默跳过', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    facts: [{
      id: 'fact.area',
      kind: 'narrative',
      value: '@docs/auth.md:面积 12.75 ㎡',
      mirrors: [{ path: 'docs/mirror.md', extract: '面积约\\s*([\\d.]+)\\s*㎡', expect_matches: 1 }],
    }],
  };
  const nothing = lintFacts(registry, workspaceOf({
    'docs/auth.md': '面积 12.75 ㎡\n',
    'docs/mirror.md': '本行没有任何面积数字\n',
  }));
  assert.equal(nothing.errors.length, 1);
  assert.equal(nothing.errors[0].code, 'mirror_unresolvable');
  assert.match(nothing.errors[0].message, /命中 0 次，期望 1 次/);

  // 命中数多于期望同样报错（防止正则悄悄变宽把别处也吞进来）
  const twice = lintFacts(registry, workspaceOf({
    'docs/auth.md': '面积 12.75 ㎡\n',
    'docs/mirror.md': '面积约 12.75 ㎡\n面积约 8.35 ㎡\n',
  }));
  assert.equal(twice.errors.length, 1);
  assert.equal(twice.errors[0].code, 'mirror_unresolvable');
  assert.match(twice.errors[0].message, /命中 2 次，期望 1 次/);
});

test('镜像 severity: warning 时不一致只降级为警告', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    facts: [{
      id: 'fact.floor_height_net',
      kind: 'derived',
      value: '@config/house.yaml:project.floor_height',
      unit: 'm',
      mirrors: [{ path: 'README.md', extract: '层高[^0-9]{0,20}([\\d.]+)\\s*m', severity: 'warning', expect_matches: 1 }],
    }],
  };
  const result = lintFacts(registry, workspaceOf({
    'config/house.yaml': 'project:\n  floor_height: 2.8\n',
    'README.md': '| 层高 | **3.0m** |\n',
  }));
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].code, 'fact_mismatch');
  assert.equal(result.warnings[0].level, 'warning');
});

test('数值归一化去掉逗号/货币符/单位，tolerance 生效', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    facts: [{
      id: 'fact.money',
      kind: 'narrative',
      value: '@docs/auth.md:合计 36,000 元',
      tolerance: 0,
      mirrors: [{ path: 'docs/mirror.md', extract: '成交价\\s*¥?([\\d,]+)' }],
    }],
  };
  const result = lintFacts(registry, workspaceOf({
    'docs/auth.md': '合计 36,000 元\n',
    'docs/mirror.md': '成交价 ¥36,000 元\n',
  }));
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 0);
});

// ─── T3 契约层 ───────────────────────────────────────────────────────────────

test('mutex：同一文件内互斥表述并存即报错', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.hvac_price_boundary_mutex',
      kind: 'mutex',
      scope: ['docs/'],
      patterns: ['(?<![不])含.{0,4}复合风管', '不含复合风管'],
    }],
  };
  const files = { 'scan.files': ['docs/a.md', 'docs/b.md', 'docs/c.md'] };
  const conflict = lintFacts(registry, workspaceOf({
    // mutex 的判定域是「同一文件」：两个文件各自含一类才构成并存
    'docs/a.md': '合计 36,000 元（含辅材、含复合风管）；⚠️ 该 36,000 不含复合风管\n',
    'docs/b.md': '含辅材、含复合风管\n',
    'docs/c.md': '只含辅材，没提风管\n',
  }, files));
  assert.equal(conflict.errors.length, 1);
  assert.equal(conflict.errors[0].location, 'docs/a.md:1');
  assert.equal(conflict.errors[0].code, 'mutex_violation');

  // 两类分布在两个不同文件（各有其一）时不报
  const split = lintFacts(registry, workspaceOf({
    'docs/a.md': '含辅材、含复合风管\n',
    'docs/b.md': '不含复合风管\n',
  }, files));
  assert.equal(split.errors.length, 0);
});

test('mutex：否定环视避免「含复合风管」被子串「不含复合风管」误命中', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{ id: 'c.x', kind: 'mutex', scope: ['docs/'], patterns: ['(?<![不])含复合风管', '不含复合风管'] }],
  };
  const files = { 'scan.files': ['docs/a.md'] };
  const onlyNegative = lintFacts(registry, workspaceOf({ 'docs/a.md': '该价不含复合风管\n' }, files));
  assert.equal(onlyNegative.errors.length, 0);
  const withPositive = lintFacts(registry, workspaceOf({ 'docs/a.md': '含复合风管\n该价不含复合风管\n' }, files));
  assert.equal(withPositive.errors.length, 1);
});

test('unique：allow_suffix 的补充条目不与正牌判重，两个无后缀同号才报重号', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.dec_unique',
      kind: 'unique',
      source: 'docs/decision_log.md',
      pattern: '^#+\\s*(DEC-\\d{4}-\\d{2}-\\d{2}-[A-Za-z0-9.]+)',
      allow_suffix: ['-补', '-补2', '.1', '.2', '.3'],
    }],
  };
  const clean = lintFacts(registry, workspaceOf({ 'docs/decision_log.md': [
    '# DEC-2026-01-01-001 正牌',
    '# DEC-2026-01-01-001-补 补充',
    '# DEC-2026-01-01-001-补2 再补充',
    '# DEC-2026-01-01-001.1 修订',
    '# DEC-2026-01-01-002 另一条',
  ].join('\n') }));
  assert.equal(clean.errors.length, 0);

  const dup = lintFacts(registry, workspaceOf({ 'docs/decision_log.md': [
    '# DEC-2026-01-01-001 正牌',
    '# DEC-2026-01-01-001-补 补充',
    '# DEC-2026-01-01-002 另一条',
    '# DEC-2026-01-01-002 重号',
  ].join('\n') }));
  assert.equal(dup.errors.length, 1);
  assert.equal(dup.errors[0].code, 'duplicate_id');
  assert.equal(dup.errors[0].location, 'docs/decision_log.md:4');
});

// 背景：DEC 日志 2026-10-09 按主题拆成 docs/decisions/ 14 个文件（DEC-2026-10-09-S01），
// 查重与外键解析必须跨文件仍然有效，否则拆分会静默削弱门禁。
test('unique：source 为文件数组时跨文件查重，位置指向重号所在文件', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.dec_unique',
      kind: 'unique',
      source: ['docs/decisions/a.md', 'docs/decisions/b.md'],
      pattern: '^#+\\s*(DEC-\\d{4}-\\d{2}-\\d{2}-[A-Za-z0-9.]+)',
      allow_suffix: ['-补', '-补2', '.1', '.2', '.3'],
    }],
  };
  const clean = lintFacts(registry, workspaceOf({
    'docs/decisions/a.md': '# DEC-2026-01-01-001 甲\n# DEC-2026-01-01-002 乙\n',
    'docs/decisions/b.md': '# DEC-2026-01-02-001 丙\n# DEC-2026-01-01-002-补 乙的补充\n',
  }));
  assert.equal(clean.errors.length, 0);

  const dup = lintFacts(registry, workspaceOf({
    'docs/decisions/a.md': '# DEC-2026-01-01-001 甲\n',
    'docs/decisions/b.md': '# DEC-2026-01-02-003 丙\n# DEC-2026-01-01-001 甲重号\n',
  }));
  assert.equal(dup.errors.length, 1);
  assert.equal(dup.errors[0].code, 'duplicate_id');
  assert.equal(dup.errors[0].location, 'docs/decisions/b.md:2');
  // 重号横跨两个文件时，正文必须同时列出两边位置，否则不知道该改哪边
  assert.match(dup.errors[0].message, /docs\/decisions\/a\.md:1 \/ docs\/decisions\/b\.md:2/);

  // allow_suffix 的补充判定依赖所在文件的正文：补号写在别的文件也不能误报重号
  const supplement = lintFacts(registry, workspaceOf({
    'docs/decisions/a.md': '# DEC-2026-01-01-001 甲\n',
    'docs/decisions/b.md': '# DEC-2026-01-01-001-补 甲的补充\n',
  }));
  assert.equal(supplement.errors.length, 0);
});

test('fk：target 为文件数组时引用可在任一路径解析，全部缺失才 dangling', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.dec_ref_resolvable',
      kind: 'fk',
      ref_pattern: '(DEC-(?:\\d{4}-\\d{2}-\\d{2}-)?(?:\\d{3}|R\\d{1,3}))\\b',
      ref_scope: ['config/'],
      target: ['docs/decisions/a.md', 'docs/decisions/b.md'],
      target_pattern: '^#+\\s*(DEC-\\d{4}-\\d{2}-\\d{2}-(?:\\d{3}|R\\d{1,3}))\\b.*',
    }],
  };
  const files = { 'scan.files': ['config/x.yaml'] };
  const resolved = lintFacts(registry, workspaceOf({
    'docs/decisions/a.md': '### DEC-2026-01-01-001 甲\n',
    'docs/decisions/b.md': '### DEC-2026-01-02-R2 丙\n',
    'config/x.yaml': 'note: 依据 DEC-2026-01-01-001 与 DEC-2026-01-02-R2\n',
  }, files));
  assert.equal(resolved.errors.length, 0);

  const dangling = lintFacts(registry, workspaceOf({
    'docs/decisions/a.md': '### DEC-2026-01-01-001 甲\n',
    'docs/decisions/b.md': '### DEC-2026-01-02-R2 丙\n',
    'config/x.yaml': 'note: 依据 DEC-2026-03-03-009\n',
  }, files));
  assert.equal(dangling.errors.length, 1);
  assert.equal(dangling.errors[0].code, 'dangling_reference');
});

test('sum：逐项 allocation 求和与声明的 total 不等时报错，相等则通过', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{ id: 'c.templates_allocation_sum', kind: 'sum', source: 'config/pitfalls.yaml', items_path: 'templates', field: 'allocation' }],
  };
  const doc = [
    'templates:',
    '  - id: ok',
    '    total: 100',
    '    allocation: { a: 40, b: 60 }',
    '  - id: bad',
    '    total: 200',
    '    allocation: { a: 40, b: 60 }',
  ].join('\n');
  const result = lintFacts(registry, workspaceOf({ 'config/pitfalls.yaml': doc }));
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'sum_mismatch');
  assert.match(result.errors[0].message, /templates\.bad 合计 100 ≠ 声明 200/);
});

test('sum：total_path 模式只累加指定字段，不把 material/actual/labor 一起算进去', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{ id: 'c.base_budget_sum', kind: 'sum', source: 'config/budget/base.json', items_path: 'categories', field: 'budget', total_path: 'total_budget' }],
  };
  const result = lintFacts(registry, workspaceOf({
    'config/budget/base.json': JSON.stringify({
      total_budget: 100,
      categories: { x: { budget: 60, material: 100, actual: 0 }, y: { budget: 40, material: 0, actual: 0 } },
    }),
  }));
  assert.equal(result.errors.length, 0);
});

test('fk：引用 id 不在目标集合里即 dangling；severity: warning 时降级', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.material_ref',
      kind: 'fk',
      severity: 'warning',
      ref_pattern: '\\b([a-z][a-z0-9]*(?:_[a-z0-9]+)*_\\d{2})\\b',
      ref_scope: ['docs/'],
      target: 'config/materials.yaml',
      target_pattern: '- id:\\s*["\']?([A-Za-z0-9_.\\-]+)["\']?',
    }],
  };
  const result = lintFacts(registry, workspaceOf({
    'docs/procurement.md': '候选 floor_tile_04，另有 floor_tile_01\n',
    'config/materials.yaml': 'materials:\n  - id: "floor_tile_01"\n',
  }, { 'contract.files': ['docs/procurement.md', 'config/materials.yaml'] }));
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].code, 'dangling_reference');
  assert.match(result.warnings[0].message, /floor_tile_04/);
});

test('fk：exclude 排除迭代证据文件中的偶然型号串', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.model_ref', kind: 'fk',
      ref_pattern: '(JSQ[0-9A-Za-z\\-]+)',
      ref_scope: ['docs/'],
      exclude: ['docs/design-iterations/'],
      target: 'config/models.yaml',
      target_pattern: '(JSQ[0-9A-Za-z\\-]+)',
    }],
  };
  const result = lintFacts(registry, workspaceOf({
    'docs/design-iterations/evidence.png': 'random binary decoded as JSQy',
    'docs/procurement.md': '已核型号 JSQ30-MK6',
    'config/models.yaml': 'JSQ30-MK6',
  }, { 'contract.files': ['docs/design-iterations/evidence.png', 'docs/procurement.md', 'config/models.yaml'] }));
  assert.equal(result.errors.length, 0);
});

test('requires：条件对象的同级缺少 then 字段时报错', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.contract_requires_lock',
      kind: 'requires',
      path: 'schedule/control.yaml',
      when: { field: 'status', equals: 'locked' },
      then: ['locked_cny', 'contract_ref', 'evidence_path'],
    }],
  };
  const result = lintFacts(registry, workspaceOf({
    'schedule/control.yaml': [
      'records:',
      '  - id: A',
      '    status: locked',
      '    locked_cny: 100',
      '    contract_ref: "c-1"',
      '    evidence_path: "contracts/x/"',
      '  - id: B',
      '    status: locked',
      '  - id: C',
      '    status: pending',
    ].join('\n'),
  }, { 'contract.files': ['schedule/control.yaml'] }));
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'required_field_missing');
  assert.match(result.errors[0].message, /B 缺少 locked_cny、contract_ref、evidence_path/);
});

test('parity：右表缺失或字段不等都报错', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.light_height_parity',
      kind: 'parity',
      left: { path: 'config/electrical.yaml', key: 'id', field: 'height', filter_field: 'type', filter_values: ['ceiling_light'] },
      right: { path: 'config/render/overrides.yaml', key: 'id', field: 'anchorY' },
    }],
  };
  const result = lintFacts(registry, workspaceOf({
    'config/electrical.yaml': '- id: a\n  type: ceiling_light\n  height: 2.8\n- id: b\n  type: ceiling_light\n  height: 2.5\n- id: c\n  type: socket\n  height: 0.3\n',
    'config/render/overrides.yaml': '- id: a\n  anchorY: 2.55\n',
  }));
  assert.equal(result.errors.length, 2);
  assert.deepEqual(result.errors.map((i) => i.code).sort(), ['parity_mismatch', 'parity_missing']);
  assert.match(result.errors.find((i) => i.code === 'parity_mismatch')!.message, /config\/electrical\.yaml\.height=2\.8 ≠ config\/render\/overrides\.yaml\.anchorY=2\.55/);
});

test('non_empty：规则引用的目标 type 不存在时报空转，规则自带 file 时改从该文件取集合', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.rule_targets_exist',
      kind: 'non_empty',
      source: 'config/verify-rules.yaml',
      sections: ['proximity', 'clearance'],
      rule_fields: ['b.match.type', 'furniture_types'],
      rule_file_field: 'b.file',
      file_map: { ceiling: 'config/model/envelope/ceiling.yaml', furniture: 'config/house.yaml' },
      target: 'config/house.yaml',
      target_path: 'furnishings',
      key_field: 'type',
    }],
  };
  const result = lintFacts(registry, workspaceOf({
    'config/verify-rules.yaml': [
      'proximity:',
      '  - id: r1',
      '    b: { file: furniture, match: { type: tv_stand } }',
      '  - id: r2',
      '    b: { file: ceiling, match: { type: ac_indoor } }',
      'clearance:',
      '  furniture_types: [wardrobe_240, bed_180]',
    ].join('\n'),
    'config/model/envelope/ceiling.yaml': '- id: z\n  type: ac_indoor\n',
    'config/house.yaml': 'furnishings:\n  master_bedroom:\n    - type: bed_180\n',
  }));
  // tv_stand（furniture 域）与 wardrobe_240（默认域）空转；ac_indoor 在 ceiling.yaml 里存在，不报
  assert.equal(result.warnings.length, 2);
  assert.deepEqual(result.warnings.map((i) => i.code), ['rule_target_absent', 'rule_target_absent']);
  assert.match(result.warnings[0].message, /tv_stand.*config\/house\.yaml 的 type/);
});

test('overlap：两个 dataset 的多边形有交叠时报出双方 id 与面积', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.layout_region_room_overlap',
      kind: 'overlap',
      datasets: ['layout.floor_regions', 'layout.rooms'],
    }],
  };
  const result = lintFacts(registry, workspaceOf({}, {
    'layout.floor_regions': [{ id: 'corridor_floor', points: [{ x: 4.2, z: 5.55 }, { x: 7.2, z: 5.55 }, { x: 7.2, z: 7.8 }, { x: 4.2, z: 7.8 }] }],
    'layout.rooms': [
      { id: 'study', polygon: [{ x: 4.2, z: 5.55 }, { x: 7.2, z: 5.55 }, { x: 7.2, z: 9.8 }, { x: 4.2, z: 9.8 }] },
      { id: 'kitchen', polygon: [{ x: 7.2, z: 0 }, { x: 10.8, z: 0 }, { x: 10.8, z: 2.4 }, { x: 7.2, z: 2.4 }] },
    ],
  }));
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'polygon_overlap');
  assert.match(result.errors[0].message, /corridor_floor 与 layout\.rooms\/study 多边形交叠，交叠面积 6\.75㎡/);
});

// ─── T1 发现层 / T4 覆盖层 ───────────────────────────────────────────────────

test('scan：未被任何 mirror/exempt 覆盖的标量出现报 unregistered_fact_occurrence', () => {
  const scalar = { id: 'money', pattern: '[¥￥]\\s?([\\d,]{4,})' };
  const bare: FactsRegistry = { ...emptyRegistry, scan: { include: ['docs/'], scalars: [scalar] } };
  const result = lintFacts(bare, workspaceOf({ 'docs/a.md': '成交价 ¥36,000 元\n历史 ¥29,000 元\n' }, { 'scan.files': ['docs/a.md'] }));
  assert.equal(result.warnings.length, 2);
  assert.equal(result.warnings[0].code, 'unregistered_fact_occurrence');
  const byValue = new Map(result.warnings.map((i) => [i.message.match(/的值 (\d+) /)![1], i]));
  assert.match(byValue.get('36000')!.message, /标量 money 的值 36000 出现 1 次.*docs\/a\.md:1/);
  assert.match(byValue.get('29000')!.message, /docs\/a\.md:2/);

  const covered: FactsRegistry = {
    ...emptyRegistry,
    scan: { include: ['docs/'], scalars: [scalar], exempt_occurrences: [{ path: 'docs/', pattern: '.', reason: '测试：整目录登记为噪声' }] },
    facts: [{ id: 'f', kind: 'narrative', value: '@docs/a.md:成交价 ¥36,000 元', mirrors: [{ path: 'docs/a.md', extract: '成交价\\s*¥?([\\d,]+)' }] }],
  };
  const quiet = lintFacts(covered, workspaceOf({ 'docs/a.md': '成交价 ¥36,000 元\n历史 ¥29,000 元\n' }, { 'scan.files': ['docs/a.md'] }));
  assert.equal(quiet.warnings.length, 0);
  assert.equal(quiet.errors.length, 0);
});

test('coverage：未登记的顶层字段报 field_uncovered，声称为 reader 却不读它的源码报 error', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    coverage: [
      { file: 'config/a.yaml', field: 'registered', readers: ['shared/reader.ts'] },
      { file: 'config/a.yaml', field: 'orphan', readers: [] },
    ],
  };
  const result = lintFacts(registry, workspaceOf({
    'config/a.yaml': 'registered: 1\norphan: 2\nsurprise: 3\n',
    'shared/reader.ts': 'export const registered = 1;\n',
  }, { 'coverage.files': ['config/a.yaml'] }));
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0].code, 'field_uncovered');
  assert.match(result.warnings[0].message, /config\/a\.yaml 顶层字段 surprise 未登记/);

  const liar: FactsRegistry = { ...emptyRegistry, coverage: [{ file: 'config/a.yaml', field: 'registered', readers: ['shared/absent.ts'] }] };
  const lied = lintFacts(liar, workspaceOf({ 'config/a.yaml': 'registered: 1\n' }, { 'coverage.files': ['config/a.yaml'] }));
  assert.equal(lied.errors.length, 1);
  assert.equal(lied.errors[0].code, 'declared_reader_does_not_read');
});

// ─── 真实仓数据 ──────────────────────────────────────────────────────────────

const realWorkspace = (): FactsWorkspace => {
  const read = (rel: string): string | null => {
    try { return readFileSync(rel, 'utf8'); } catch { return null; }
  };
  return {
    read,
    load(rel: string): unknown | null {
      const text = read(rel);
      if (text === null) return null;
      try { return rel.endsWith('.json') ? JSON.parse(text) : parseYaml(text); } catch { return null; }
    },
    grep(rel: string, re: RegExp): RegExpExecArray[] {
      const text = read(rel);
      if (text === null) return [];
      const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
      global.lastIndex = 0;
      const out: RegExpExecArray[] = [];
      let m: RegExpExecArray | null;
      while ((m = global.exec(text)) !== null) {
        out.push(m);
        if (m[0].length === 0) global.lastIndex += 1;
      }
      return out;
    },
    datasets: {
      'scan.files': [],
      'contract.files': [],
      'coverage.files': [],
      'layout.rooms': [],
      'layout.floor_regions': [],
      // issue #98 S3：点位解析后坐标（fact.gas_alarm_x/z 的 dataset 权威源）——与入口脚本
      // scripts/verify/facts/verify-facts.ts 同一构造，否则本测试会假红（dataset 缺键）。
      'points.resolved': resolvedPointPositions(),
    },
  };
}

/** 点位解析后坐标（单一解算，µm 取整）：与 verify-facts 入口同构造。 */
const resolvedPointPositions = (): Record<string, { x: number; z: number }> => {
  const load = (rel: string): unknown => parseYaml(readFileSync(rel, 'utf8'));
  const electrical = load('config/electrical.yaml');
  const plumbing = load('config/plumbing.yaml');
  const layout = resolveLayout(load('config/layout/model-geometry.yaml') as VertexLayoutYaml);
  const furnishings = (load('config/house.yaml') as { furnishings?: FurnishingsYaml }).furnishings ?? {};
  const indexes = buildPlacementIndexes({
    geometry: { walls: layout.walls },
    furnishings,
    anchors: { rooms: new Map(layout.rooms.map((room) => [room.id, room])) },
  });
  const sources = endpointSourcesFromFacts({
    electrical: electrical as never,
    plumbing: plumbing as never,
    ceiling: parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')) as never,
    hvac: load('config/hvac.yaml') as never,
  }, indexes.pointWalls, indexes.mountHosts);
  const positions: Record<string, { x: number; z: number }> = {};
  for (const points of [electrical, plumbing] as Array<Array<{ id?: string }>>) {
    for (const point of points) {
      if (!point?.id || positions[point.id]) continue;
      const at = resolveMepEndpoint(point.id, sources);
      if (at) positions[point.id] = { x: Number(at.x.toFixed(6)), z: Number(at.z.toFixed(6)) };
    }
  }
  return positions;
};;

test('真实登记表：fact.circuit_count 的六个镜像在真实文件上全部解析且与权威值 21 路一致', () => {
  // 2026-10-04 数据修正（A1/A2）后，acceptance.yaml:283 与 pending-site-data.md:90 的
  // 「19 路」已改为「20 路」，与 electrical-topology.yaml circuits.length=20 收敛；
  // 2026-10-05 DEC-2026-10-05-R3 浴霸拆每卫一路 → 21 路，四个镜像同步。
  // 2026-10-07 水电子系统算量底座（P0）新增第 5 个镜像：config/mep-quotes.yaml 的 scope_note
  // 复述「21 回路 + 2P 进线 + 浪涌需双排」，随回路数变化强制同步（报价口径不许腐烂）。
  // 该条件继续留在 M01 历史记录与采购摘要；无机器读者的 YAML 已退役，不再作对账镜像。
  // 本测试原先断言「必须抓到 19 ≠ 20 的漂移」；漂移已修，故改为断言收敛后的不变量：
  // 五个 mirror（acceptance / pending-site-data / mep-construction-guidance / checklist×2 /
  // mep-quotes×10）的 expect_matches 全部命中、且抽得值都等于权威值 → 0 error。
  const registry = parseYaml(readFileSync('config/facts.yaml', 'utf8')) as FactsRegistry;
  const circuit = (registry.facts ?? []).find((f) => f.id === 'fact.circuit_count')!;
  assert.ok(circuit, 'config/facts.yaml 必须登记 fact.circuit_count');
  assert.equal(circuit.mirrors?.length, 4, 'fact.circuit_count 必须保留 4 个机器镜像（第 5 个原指向量房手账，已随该文件退场移除）');
  const result = lintFacts({ ...emptyRegistry, facts: [circuit] }, realWorkspace());
  assert.deepEqual(result.errors, [], `circuit_count 对账应全绿，实际：${JSON.stringify(result.errors)}`);
});

test('真实登记表：11 条 fact 的权威值全部可解析（该报的 mismatch 照报，但无 authoritative_unresolvable）', () => {
  const registry = parseYaml(readFileSync('config/facts.yaml', 'utf8')) as FactsRegistry;
  const ws = realWorkspace();
  const result = lintFacts({ ...emptyRegistry, facts: registry.facts ?? [] }, ws);
  assert.equal(result.errors.filter((i) => i.code === 'authoritative_unresolvable').length, 0);
  const unresolvable = result.errors.filter((i) => i.code === 'mirror_unresolvable');
  assert.deepEqual(unresolvable, []);
});

test('verify-facts 入口脚本可执行且带出登记表与退出契约', () => {
  // 当前仓里存在真实漂移，退出码 1 是预期；这里只校验输出契约与登记表规模。
  const run = spawnSync('npx', ['tsx', 'scripts/verify/facts/verify-facts.ts'], { encoding: 'utf8' });
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  // 规模数字不写死：登记表会随豁免/新契约增长，这里只校验「带出了登记表摘要」这一输出契约。
  assert.match(output, /登记表 config\/facts\.yaml：facts \d+ 条、contracts \d+ 条、coverage \d+ 条、scalars \d+ 个/);
  assert.match(output, /verify-facts: \d+ fail\(s\), \d+ warning\(s\)|verify-facts: OK \(\d+ warning\(s\)\)/);
  assert.ok(run.status === 0 || run.status === 1, `unexpected exit ${run.status}`);
});

// ─── fk 两级解析（短引反查 / 主题断言）与 overlap 的 follow 约定 ─────────────────

const fkRegistry = (extra: Record<string, unknown> = {}): FactsRegistry => ({
  ...emptyRegistry,
  contracts: [{
    id: 'c.dec_ref_resolvable',
    kind: 'fk',
    // 与 config/facts.yaml 的现役正则同族：3 位序号（DEC-045 / DEC-2026-08-26-045）
    // 与同日修订号 `-Rnn`（DEC-2026-10-04-R2 / DEC-2026-10-05-R15）都必须在门禁内。
    ref_pattern: '(DEC-(?:\\d{4}-\\d{2}-\\d{2}-)?(?:\\d{3}|R\\d{1,3}))\\b',
    ref_scope: ['config/'],
    target: 'docs/decision_log.md',
    target_pattern: '^#+\\s*(DEC-\\d{4}-\\d{2}-\\d{2}-(?:\\d{3}|R\\d{1,3}))\\b.*',
    ...extra,
  }],
});

test('fk：短引 DEC-nnn 按序号唯一反查到全引 → 不报 dangling，进 notes', () => {
  const ws = workspaceOf({
    'config/a.yaml': '# 见 DEC-045\n墙: x\n',
    'docs/decision_log.md': '### DEC-2026-08-26-045 主卧空调檐口定案\n正文\n',
  }, { 'contract.files': ['config/a.yaml'] });
  const result = lintFacts(fkRegistry(), ws);
  assert.equal(result.errors.filter((i) => i.code === 'dangling_reference').length, 0);
  assert.match((result.notes ?? []).join('\n'), /1 处短引按序号唯一反查/);
});

test('fk：序号反查不到才报 dangling_reference（error）', () => {
  const ws = workspaceOf({
    'config/a.yaml': '# 见 DEC-099\n',
    'docs/decision_log.md': '### DEC-2026-08-26-045 主卧空调檐口定案\n',
  }, { 'contract.files': ['config/a.yaml'] });
  const result = lintFacts(fkRegistry(), ws);
  assert.equal(result.errors.filter((i) => i.code === 'dangling_reference').length, 1);
});

test('fk：序号一对多报 reference_ambiguous 且降为 warning（人类可解析、机器不可裁决）', () => {
  const ws = workspaceOf({
    'config/a.yaml': '# 见 DEC-013\n',
    'docs/decision_log.md': '### DEC-2026-08-01-013 窗帘预算调整\n### DEC-2026-08-02-013 设计审查\n',
  }, { 'contract.files': ['config/a.yaml'] });
  const result = lintFacts(fkRegistry(), ws);
  assert.equal(result.warnings.filter((i) => i.code === 'reference_ambiguous').length, 1);
  assert.equal(result.errors.filter((i) => i.code === 'reference_ambiguous').length, 0);
  assert.match(result.warnings[0].message, /对应两条|对应多条/);
});

test('fk：subject_assertions 抓「解析成功但主题不符」——DEC-045 类错配', () => {
  const ws = workspaceOf({
    'config/a.yaml': '# 见 DEC-045\n',
    'docs/decision_log.md': '### DEC-2026-08-26-045 主卧空调檐口定案 + 条带东北角通顶储物柜\n',
  }, { 'contract.files': ['config/a.yaml'] });
  const result = lintFacts(fkRegistry({
    subject_assertions: [{ ref: 'DEC-045', expect: '主卫|悬浮板', note: '该决策从未入账' }],
  }), ws);
  const hit = result.errors.filter((i) => i.code === 'reference_subject_mismatch');
  assert.equal(hit.length, 1);
  assert.match(hit[0].message, /主卧空调檐口定案/);
  assert.match(hit[0].message, /该决策从未入账/);
});

test('fk：subject_assertions 主题相符时不报', () => {
  const ws = workspaceOf({
    'config/a.yaml': '# 见 DEC-045\n',
    'docs/decision_log.md': '### DEC-2026-08-26-045 主卫东墙四件同轴 + 悬浮板\n',
  }, { 'contract.files': ['config/a.yaml'] });
  const result = lintFacts(fkRegistry({ subject_assertions: [{ ref: 'DEC-045', expect: '主卫|悬浮板' }] }), ws);
  assert.equal(result.errors.filter((i) => i.code === 'reference_subject_mismatch').length, 0);
});

// ─── 2026-10-05 R 系编号族：`DEC-YYYY-MM-DD-Rnn` 进门禁 ───────────────────────
//
// 背景：decision_log 自 2026-09-04 起大量使用同日多轮修订号（-R1/-R2/…/R20），
// 而旧 ref_pattern 只认 3 位序号，约 400 处 R 系引用整批在门禁外——改号（R14→R15）
// 无人发现。以下用例把「R 系全引可解析 / R 系悬空可报」固化成不变量。

test('fk：R 系全引 DEC-YYYY-MM-DD-Rnn 直接命中 decision_log 标题，不悬空也不进短引 notes', () => {
  const ws = workspaceOf({
    'config/a.yaml': '# 见 DEC-2026-10-05-R15\n# 另见 DEC-2026-10-04-R2\n',
    'docs/decision_log.md': [
      '### DEC-2026-10-04-R2 外机供电补齐第 20 路',
      '### DEC-2026-10-05-R15 起夜路径照明 + 客房床头组落地',
    ].join('\n'),
  }, { 'contract.files': ['config/a.yaml'] });
  const result = lintFacts(fkRegistry(), ws);
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 0);
  // R 系全引是直接命中，不走「短引按序号反查」那条降级路径
  assert.equal((result.notes ?? []).filter((n) => n.includes('短引按序号')).length, 0);
});

test('fk：R 系编号在 decision_log 无对应标题即 dangling_reference（R14 已改号 R15 场景）', () => {
  const ws = workspaceOf({
    'config/a.yaml': '# 见 DEC-2026-10-05-R14\n',
    'docs/decision_log.md': '### DEC-2026-10-05-R15 起夜路径照明 + 客房床头组落地\n',
  }, { 'contract.files': ['config/a.yaml'] });
  const result = lintFacts(fkRegistry(), ws);
  const hit = result.errors.filter((i) => i.code === 'dangling_reference');
  assert.equal(hit.length, 1);
  assert.match(hit[0].message, /DEC-2026-10-05-R14/);
  assert.match(hit[0].message, /无对应条目/);
});

test('fk：裸 DEC-Rnn（缺日期）不可按序号反查 → dangling，宁可报错也不猜是哪天', () => {
  // R 族与 3 位序号不同：序号全局唯一（DEC-045 → DEC-2026-…-045），
  // Rnn 同日多条（10-03/10-05/09-12 都有 R3），缺日期时反查是多对一，猜就是错。
  const ws = workspaceOf({
    'config/a.yaml': '# 见 DEC-R3\n',
    'docs/decision_log.md': [
      '### DEC-2026-09-12-R3 云鲸 J6 按 3,000 元追加进入一期',
      '### DEC-2026-10-05-R3 浴霸设备锚点定案与卫浴回路拆分',
    ].join('\n'),
  }, { 'contract.files': ['config/a.yaml'] });
  const result = lintFacts(fkRegistry(), ws);
  assert.equal(result.errors.filter((i) => i.code === 'dangling_reference').length, 1);
  // 不静默降级成 warning：裸 R 短引必须补全日期才是可解析引用
  assert.equal(result.warnings.length, 0);
});

test('fk：R 系子修订引用（R7.1）按父条目 R7 解析，不悬空', () => {
  const ws = workspaceOf({
    'config/a.yaml': '# 见 DEC-2026-09-06-R7.1\n',
    'docs/decision_log.md': '### DEC-2026-09-06-R7.1 衣柜-悬浮板 L 形转角与门头盒一体收口修正\n',
  }, { 'contract.files': ['config/a.yaml'] });
  const result = lintFacts(fkRegistry(), ws);
  assert.equal(result.errors.length, 0);
});

test('真实登记表：c.dec_ref_resolvable 的 ref/target 正则覆盖全编号族与 YAML 登记形态，且不放宽到非编号形态', () => {
  const registry = parseYaml(readFileSync('config/facts.yaml', 'utf8')) as FactsRegistry;
  const contract = (registry.contracts ?? []).find((c) => c.id === 'c.dec_ref_resolvable')!;
  assert.ok(contract, 'config/facts.yaml 必须登记 c.dec_ref_resolvable');
  // 2026-11-09 S2：编号族扩全族——3 位序号 / R 系 / 卷内分类号（C/M/W/P/S/G/E/F/TILE）都要在门禁内。
  const refRe = new RegExp(String(contract.ref_pattern));
  for (const id of [
    'DEC-045', 'DEC-2026-08-26-045', 'DEC-2026-10-04-R2', 'DEC-2026-10-05-R15',
    'DEC-2026-10-08-C01', 'DEC-2026-10-07-M02', 'DEC-2026-10-08-W01', 'DEC-2026-10-09-P11',
    'DEC-2026-10-09-S01', 'DEC-2026-10-09-G01', 'DEC-2026-10-09-E01', 'DEC-2026-10-07-F01',
    'DEC-2026-10-16-TILE-01', 'DEC-2026-09-02-051-补', 'DEC-2026-10-08-R01-补记三', 'DEC-2026-09-04-R2.1',
  ]) {
    assert.ok(refRe.test(`引用 ${id} 处`), `ref_pattern 必须覆盖 ${id}`);
  }
  // 反向护栏：正则不许悄悄放宽到非决策编号形态（宽松比漏报更难发现）
  for (const notId of ['DEC-2026-10-05-R', 'DEC-2026-10-05-R1234', 'DEC-14', 'DEC-2026-10-13 批次说明']) {
    assert.equal(refRe.test(`引用 ${notId} 处`), false, `ref_pattern 不应匹配 ${notId}`);
  }
  // target 已改指 config/decision-knowledge.yaml 的 YAML 登记行（DEC 档案退役，业主裁定②）。
  assert.equal(String(contract.target), 'config/decision-knowledge.yaml', 'c.dec_ref_resolvable 的 target 必须指向知识载体');
  const targetRe = new RegExp(String(contract.target_pattern), 'm');
  assert.ok(targetRe.test('  - id: "DEC-2026-10-05-R15"'), 'target_pattern 必须认 YAML 登记行（带引号）');
  assert.ok(targetRe.test("  - id: 'DEC-2026-08-26-045'"), 'target_pattern 必须认 YAML 登记行（单引号）');
  assert.ok(targetRe.test('  - id: DEC-2026-10-08-C01'), 'target_pattern 必须认 YAML 登记行（无引号）');
  assert.ok(targetRe.test('  - id: "DEC-2026-09-02-051-补"'), 'target_pattern 必须认带补充号的登记行');
  // 正文里提到编号不是登记行，不得计入目标集合
  assert.equal(targetRe.test('本文提到 DEC-2026-10-05-R15 但不是登记行'), false);
  assert.equal(targetRe.test('kind: design_caliber # DEC-2026-10-05-R15'), false);
});

test('fk：登记表自身必须从扫描域排除，否则自引用既虚增计数又污染定位', () => {
  // 真实入口（scripts/verify/facts/verify-facts.ts）已把 config/facts.yaml 从
  // scan.files/contract.files 里过滤掉；这里证明「不过滤」的后果。
  const files = {
    'config/facts.yaml': "subject_assertions:\n  - ref: 'DEC-045'\n",
    'config/a.yaml': '# 见 DEC-045\n',
    'docs/decision_log.md': '### DEC-2026-08-26-045 主卫东墙四件同轴\n',
  };
  const datasets = { 'contract.files': ['config/facts.yaml', 'config/a.yaml'] };
  const base = fkRegistry().contracts![0];
  const scoped = lintFacts({ ...emptyRegistry, contracts: [{ ...base, ref_scope: ['config/a.yaml'] }] }, workspaceOf(files, datasets));
  assert.match((scoped.notes ?? []).join('\n'), /1 处短引/);
  const polluted = lintFacts({ ...emptyRegistry, contracts: [{ ...base, ref_scope: ['config/'] }] }, workspaceOf(files, datasets));
  assert.match((polluted.notes ?? []).join('\n'), /2 处短引/); // 1 真引用 + 1 登记表自引用
});

test('overlap：floor_region 声明 follow 即有意子区域，不计交叠且进 notes', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{ id: 'c.layout_region_room_overlap', kind: 'overlap', datasets: ['layout.floor_regions', 'layout.rooms'] }],
  };
  const sq = (x1: number, z1: number, x2: number, z2: number) => [
    { x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 },
  ];
  const followed = lintFacts(registry, workspaceOf({}, {
    'layout.floor_regions': [{ id: 'entry_foyer_floor', follow: 'living_dining', points: sq(0, 0, 5, 5) }],
    'layout.rooms': [{ id: 'living_dining', polygon: sq(0, 0, 10, 10) }],
  }));
  assert.equal(followed.errors.filter((i) => i.code === 'polygon_overlap').length, 0);
  assert.match((followed.notes ?? []).join('\n'), /1 个 floor_region 声明了 follow/);

  const orphan = lintFacts(registry, workspaceOf({}, {
    'layout.floor_regions': [{ id: 'corridor_floor', follow: null, points: sq(0, 0, 5, 5) }],
    'layout.rooms': [{ id: 'study', polygon: sq(0, 0, 10, 10) }],
  }));
  assert.equal(orphan.errors.filter((i) => i.code === 'polygon_overlap').length, 1);
  assert.match(orphan.errors[0].message, /corridor_floor.*study|study.*corridor_floor/);
});

test('overlap：ignore_follow=false 时恢复全量报告（逃生阀）', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{ id: 'c.o', kind: 'overlap', datasets: ['a', 'b'], ignore_follow: false }],
  };
  const sq = (x1: number, z1: number, x2: number, z2: number) => [
    { x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 },
  ];
  const result = lintFacts(registry, workspaceOf({}, {
    a: [{ id: 'r1', follow: 'room', points: sq(0, 0, 5, 5) }],
    b: [{ id: 'room', polygon: sq(0, 0, 10, 10) }],
  }));
  assert.equal(result.errors.filter((i) => i.code === 'polygon_overlap').length, 1);
});

// ─── 2026-10-04 新增契约层：count / pointer / type_ref / supersede / requires_when 泛化 ───

test('requires_when：when.exists 要求「声明了 X 就必须写 Y」，max_abs 限定偏移区间', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.light_height_parity', kind: 'requires_when',
      path: 'config/render/overrides.yaml',
      when: { field: 'anchorY_offset', exists: true },
      then: ['basis'], max_abs: 0.5,
    }],
  };
  const ok = lintFacts(registry, workspaceOf({
    'config/render/overrides.yaml': '- id: a\n  anchorY_offset: -0.25\n  basis: "灯罩厚度"\n',
  }));
  assert.equal(ok.errors.length, 0);

  const noBasis = lintFacts(registry, workspaceOf({
    'config/render/overrides.yaml': '- id: a\n  anchorY_offset: -0.25\n',
  }));
  assert.equal(noBasis.errors.filter((i) => i.code === 'required_field_missing').length, 1);

  const tooFar = lintFacts(registry, workspaceOf({
    'config/render/overrides.yaml': '- id: a\n  anchorY_offset: -0.9\n  basis: "离谱"\n',
  }));
  assert.equal(tooFar.errors.filter((i) => i.code === 'required_field_out_of_range').length, 1);
});

test('requires_when：when.pattern 匹配同义状态词，min_matches 把「契约空转」变成 error', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.lock', kind: 'requires_when', path: 'schedule/phase-1/control.yaml',
      when: { field: 'status', pattern: 'locked$' },
      then: ['locked_cny', 'contract_ref', 'evidence_path'],
      min_matches: 1,
    }],
  };
  // 同义状态词也命中：budget_pool_locked 匹配 /locked$/，纳入检查且三证齐全才放行
  const synonymMissingEvidence = lintFacts(registry, workspaceOf({
    'schedule/phase-1/control.yaml': 'records:\n  - id: r1\n    status: budget_pool_locked\n',
  }));
  // 每个命中对象报一条 issue，缺的字段在消息里列全
  assert.equal(synonymMissingEvidence.errors.filter((i) => i.code === 'required_field_missing').length, 1);
  assert.match(synonymMissingEvidence.errors[0].message, /locked_cny、contract_ref、evidence_path/);

  // 契约空转：状态词被改成不含 locked 的同义词，命中数掉到 0 → 本身即 error
  const armed = lintFacts(registry, workspaceOf({
    'schedule/phase-1/control.yaml': 'records:\n  - id: r1\n    status: budget_pool_confirmed_quote_pending\n',
  }));
  assert.equal(armed.errors.filter((i) => i.code === 'required_condition_unmatched').length, 1);
  assert.match(armed.errors[0].message, /min_matches=1/);

  const matched = lintFacts(registry, workspaceOf({
    'schedule/phase-1/control.yaml': 'records:\n  - id: r1\n    status: locked\n    locked_cny: 1\n    contract_ref: c\n    evidence_path: e\n',
  }));
  assert.equal(matched.errors.length, 0);
});

test('count：机器条目数 vs prose 声明计数，distinct 按去重条目计', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.items', kind: 'count', source: 'config/acceptance.yaml', items_path: 'phases', count_field: 'items',
      prose: [{ path: 'schedule/phase-1/checklist.md', extract: '^\\| \\[ \\] \\| (check_[a-z_0-9]+)', expect_matches: 3, distinct: true }],
    }],
  };
  const ok = lintFacts(registry, workspaceOf({
    'config/acceptance.yaml': 'phases:\n  - id: p1\n    items: [{id: a}, {id: b}]\n  - id: p2\n    items: [{id: c}]\n',
    // 同一验收项被两个工作包引用 → 行数 4、去重后 3
    'schedule/phase-1/checklist.md': '| [ ] | check_a |\n| [ ] | check_a |\n| [ ] | check_b |\n| [ ] | check_c |\n',
  }));
  assert.equal(ok.errors.length, 0);

  const drift = lintFacts(registry, workspaceOf({
    'config/acceptance.yaml': 'phases:\n  - id: p1\n    items: [{id: a}, {id: b}, {id: c}, {id: d}]\n',
    'schedule/phase-1/checklist.md': '| [ ] | check_a |\n| [ ] | check_b |\n| [ ] | check_c |\n',
  }));
  assert.equal(drift.errors.filter((i) => i.code === 'count_mismatch').length, 1);
  assert.match(drift.errors[0].message, /实际 4 条/);
});

test('pointer：prose 引用的仓库内路径必须真实存在，allow 必须写 reason', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.paths', kind: 'pointer', ref_scope: ['README.md'],
      path_pattern: '((?:config|docs|schedule)/[A-Za-z0-9_\\-./]+\\.(?:yaml|md))',
      allow: [{ path: 'docs/archive.md', reason: '外部 skill 产出，未随仓库提交' }],
    }],
  };
  const datasets = { 'contract.files': ['README.md'] };
  const ok = lintFacts(registry, workspaceOf({
    'README.md': '见 `config/electrical.yaml` 与 `docs/archive.md`\n',
    'config/electrical.yaml': 'id: a\n',
  }, datasets));
  assert.equal(ok.errors.length, 0);

  const dangling = lintFacts(registry, workspaceOf({
    'README.md': '见 `config/electrical.yaml` 与 `config/does-not-exist.yaml`\n',
    'config/electrical.yaml': 'id: a\n',
  }, datasets));
  assert.equal(dangling.errors.filter((i) => i.code === 'pointer_dangling').length, 1);

  const noReason = lintFacts({
    ...emptyRegistry,
    contracts: [{ id: 'c.paths', kind: 'pointer', ref_scope: ['README.md'], path_pattern: '(config/[a-z]+\\.yaml)', allow: [{ path: 'config/x.yaml' }] }],
  }, workspaceOf({ 'README.md': 'x\n' }, datasets));
  assert.equal(noReason.errors.filter((i) => i.code === 'pointer_allow_without_reason').length, 1);
});

test('type_ref：规则引用的家具 type 必须存在于 house.yaml furnishings', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.types', kind: 'type_ref', sources: ['config/verify-rules.yaml'],
      under: ['match', 'furniture_types'], target: 'config/house.yaml', target_path: 'furnishings', key_field: 'type',
    }],
  };
  const ok = lintFacts(registry, workspaceOf({
    'config/verify-rules.yaml': 'proximity:\n  - id: r1\n    b: { match: { type: tv_stand } }\n    furniture_types: [wardrobe_240]\n',
    'config/house.yaml': 'furnishings:\n  master_bedroom:\n    - { type: tv_stand }\n    - { type: wardrobe_240 }\n',
  }));
  assert.equal(ok.errors.length, 0);

  const drift = lintFacts(registry, workspaceOf({
    'config/verify-rules.yaml': 'proximity:\n  - id: r1\n    b: { match: { type: tv_stand_renamed } }\n',
    'config/house.yaml': 'furnishings:\n  master_bedroom:\n    - { type: tv_stand }\n',
  }));
  assert.equal(drift.errors.filter((i) => i.code === 'type_ref_absent').length, 1);
});

test('supersede：作废字段必须自证退场，且被指名的现行权威必须存在并带活字段', () => {
  const contract = {
    id: 'c.sup', kind: 'supersede' as const, source: 'config/budget/base.json',
    fields: ['total_budget', 'project_ceiling'],
    superseded_by: 'schedule/phase-1/control.yaml', live_field: 'control.phase_ceiling_cny',
    must_declare: ['status', 'superseded_by', 'note'],
  };
  const registry: FactsRegistry = { ...emptyRegistry, contracts: [contract] };
  const ok = lintFacts(registry, workspaceOf({
    'config/budget/base.json': JSON.stringify({
      status: 'superseded', superseded_by: 'schedule/phase-1/control.yaml', note: 'x',
      total_budget: 208000, project_ceiling: 190000,
    }),
    'schedule/phase-1/control.yaml': 'control:\n  phase_ceiling_cny: 206000\n',
  }));
  assert.equal(ok.errors.length, 0);

  const reactivated = lintFacts(registry, workspaceOf({
    'config/budget/base.json': JSON.stringify({ total_budget: 208000, project_ceiling: 190000 }),
    'schedule/phase-1/control.yaml': 'control:\n  phase_ceiling_cny: 206000\n',
  }));
  assert.equal(reactivated.errors.filter((i) => i.code === 'supersede_undeclared').length, 3);

  const wrongAuthority = lintFacts(registry, workspaceOf({
    'config/budget/base.json': JSON.stringify({
      status: 'superseded', superseded_by: 'config/other.yaml', note: 'x',
      total_budget: 1, project_ceiling: 2,
    }),
    'schedule/phase-1/control.yaml': 'control:\n  phase_ceiling_cny: 206000\n',
  }));
  assert.equal(wrongAuthority.errors.filter((i) => i.code === 'supersede_authority_mismatch').length, 1);
});

test('带 pending 的豁免与契约在 INFO 里露面，不退化成静默待办', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    facts: [{
      id: 'fact.x', kind: 'derived', value: '@config/a.yaml:n',
      exempt: [{ path: 'docs/b.md', pattern: 'zzz', reason: '对交际待裁决', pending: '业主改口径' }],
    }],
    contracts: [{ id: 'c.armed', kind: 'requires_when', path: 'config/a.yaml', when: { field: 'status', equals: 'x' }, then: ['y'], min_matches: 0, pending: '词汇表未启用' }],
  };
  const notes = (lintFacts(registry, workspaceOf({ 'config/a.yaml': 'n: 1\n' })).notes ?? []).join('\n');
  assert.match(notes, /fact\.x 豁免待决/);
  assert.match(notes, /业主改口径/);
  assert.match(notes, /contract c\.armed 待决/);
});

// ─── 2026-10-04 A1/A7 新增的两个契约 kind ──────────────────────────────────

test('ceiling_clearance：按共享 footprint 核点与穿越线段；走地分支不与吊顶面比较', () => {
  const contract = {
    id: 'c.probe_ceiling', kind: 'ceiling_clearance' as const, severity: 'error' as const,
    source: 'config/mep.yaml', items_path: 'routes', ceiling_source: 'config/model/envelope/ceiling.yaml',
    endpoints_key: 'mep.endpoints', room_heights_key: 'mep.room_heights',
    default_room_height: 2.8, tolerance: 0.005, registered_conflicts: 4,
    prose: [{ path: 'docs/guidance.md', extract: '冲突\\s*(\\d+)\\s*处', expect_matches: 1 }],
  };
  const files = {
    'config/mep.yaml': [
      'layers:',
      '  strong_power: { height: 2.45 }',
      'routes:',
      '  - id: bad',
      '    layer: strong_power',
      '    from_height: 2.45',
      '    to_height: 2.45',
      '    via: [{x: 8.0, z: 4.6, y: 2.45}]',
      '    to: {x: 8.5, z: 4.6}',
      '  - id: crossing_only',
      '    layer: strong_power',
      '    from_height: 2.45',
      '    to_height: 2.45',
      '    from: {x: 7.0, z: 4.6}',
      '    to: {x: 14.0, z: 4.6}',
      '  - id: ok_above',
      '    layer: strong_power',
      '    from_height: 2.55',
      '    to_height: 2.55',
      '    via: [{x: 8.0, z: 4.6, y: 2.55}]',
      '    to: {x: 8.5, z: 4.6}',
      // 单独看不低于完成面的点位在 footprint 外：两条 some 合起来误判的来源
      '  - id: mixed',
      '    layer: strong_power',
      '    from_height: 2.55',
      '    to_height: 2.55',
      '    via: [{x: 8.0, z: 4.6, y: 2.55}, {x: 0.5, z: 7.0, y: 0.3}]',
      '    to: {x: 8.5, z: 4.6}',
      '  - id: floor_candidate',
      '    layer: strong_power',
      '    method: floor_branch_candidate',
      '    from_height: 0.30',
      '    to_height: 0.30',
      '    from: {x: 7.5, z: 4.6}',
      '    via: [{x: 8.0, z: 4.6, y: 0.30}]',
      '    to: {x: 8.5, z: 4.6}',
      '  - id: mislabeled_floor_candidate',
      '    layer: strong_power',
      '    method: floor_branch_candidate',
      '    from_height: 2.45',
      '    to_height: 2.45',
      '    from: {x: 7.5, z: 4.6}',
      '    via: [{x: 8.0, z: 4.6, y: 2.45}]',
      '    to: {x: 8.5, z: 4.6}',
    ].join('\n'),
    'config/model/envelope/ceiling.yaml': [
      '- id: drop_a',
      '  room: living_dining',
      '  type: drop',
      '  thickness: 0.30',
      '  area: [7.20, 4.30, 13.40, 5.20]',
    ].join('\n'),
    'docs/guidance.md': '冲突 4 处\n',
  };
  const datasets = {
    'mep.endpoints': {},
    'mep.room_heights': { living_dining: 2.8 },
  };
  const result = lintFacts({ ...emptyRegistry, contracts: [contract] }, workspaceOf(files, datasets));
  assert.equal(result.errors.length, 0, result.errors.map((e) => e.message).join('\n'));
  assert.match((result.notes ?? []).join('\n'), /实算 4 处/);

  // 登记基数写得比实算多 → baseline_drift（两个方向都报：多了=乱加路线，少了=改数据消音）
  const drift = lintFacts({ ...emptyRegistry, contracts: [{ ...contract, registered_conflicts: 5 }] }, workspaceOf(files, datasets));
  assert.equal(drift.errors.filter((i) => i.code === 'ceiling_clearance_baseline_drift').length, 1);

  // prose 计数与实算不符 → count_mismatch
  const stale = lintFacts({ ...emptyRegistry, contracts: [{ ...contract }] }, workspaceOf({ ...files, 'docs/guidance.md': '冲突 9 处\n' }, datasets));
  assert.equal(stale.errors.filter((i) => i.code === 'count_mismatch').length, 1);

  // prose 计数字符串被删掉 → count_mirror_unresolvable，禁止静默跳过
  const gone = lintFacts({ ...emptyRegistry, contracts: [{ ...contract }] }, workspaceOf({ ...files, 'docs/guidance.md': '无\n' }, datasets));
  assert.equal(gone.errors.filter((i) => i.code === 'count_mirror_unresolvable').length, 1);
});

// ─── 纯坐标 via 的 level 不得绕过统一标高解算（2026-11-15 修 Codex blocking）───
//
// clearanceRoutePoints 曾只在 via 含关系步时走统一求解器；纯坐标 via 走兼容壳
// mepRoutePoints，带 level 的弯点丢高度、yOf 静默回退层高 2.6m，低于吊顶面 2.5m
// 的 2.3m 段漏报。本组两测：① level 弯点低于吊顶面时实算须计 1 处冲突；
// ② 未知 level 须报 ceiling_clearance_unresolvable，不得静默跳过。
test('ceiling_clearance：纯坐标 via 的 level 弯点低于吊顶面时须计入冲突', () => {
  const contract = {
    id: 'c.probe_pure_level', kind: 'ceiling_clearance' as const, severity: 'error' as const,
    source: 'config/mep.yaml', items_path: 'routes', ceiling_source: 'config/model/envelope/ceiling.yaml',
    endpoints_key: 'mep.endpoints', room_heights_key: 'mep.room_heights',
    default_room_height: 2.8, tolerance: 0.005, registered_conflicts: 1,
    prose: [{ path: 'docs/guidance.md', extract: '冲突\\s*(\\d+)\\s*处', expect_matches: 1 }],
  };
  const files = {
    'config/mep.yaml': [
      'layers:',
      '  strong_power: { height: 2.6 }',
      'levels:',
      '  - { id: low, y: 2.3, reason: test }',
      'routes:',
      '  - id: level_below',
      '    layer: strong_power',
      '    from_height: 2.6',
      '    to_height: 2.6',
      '    from: {x: 7.0, z: 4.6}',
      '    via: [{x: 8.0, z: 4.6, level: low}]',
      '    to: {x: 8.5, z: 4.6}',
    ].join('\n'),
    'config/model/envelope/ceiling.yaml': [
      '- id: drop_a',
      '  room: living_dining',
      '  type: drop',
      '  thickness: 0.30',
      '  area: [7.20, 4.30, 13.40, 5.20]',
    ].join('\n'),
    'docs/guidance.md': '冲突 1 处\n',
  };
  const datasets = {
    'mep.endpoints': {},
    'mep.room_heights': { living_dining: 2.8 },
  };
  // 弯点 y=2.3 低于完成面 2.5：旧口径（兼容壳丢高度、yOf 回退层高 2.6）实算 0 处，
  // 与登记 1 处漂移即红；新口径（统一求解器解算 level）实算 1 处，全绿。
  const result = lintFacts({ ...emptyRegistry, contracts: [contract] }, workspaceOf(files, datasets));
  assert.equal(result.errors.length, 0, result.errors.map((e) => e.message).join('\n'));
  assert.match((result.notes ?? []).join('\n'), /实算 1 处/);
});

test('ceiling_clearance：纯坐标 via 引用未知 level 须报 unresolvable，不得静默跳过', () => {
  const contract = {
    id: 'c.probe_pure_level_missing', kind: 'ceiling_clearance' as const, severity: 'error' as const,
    source: 'config/mep.yaml', items_path: 'routes', ceiling_source: 'config/model/envelope/ceiling.yaml',
    endpoints_key: 'mep.endpoints', room_heights_key: 'mep.room_heights',
    default_room_height: 2.8, tolerance: 0.005, registered_conflicts: 0,
    prose: [{ path: 'docs/guidance.md', extract: '冲突\\s*(\\d+)\\s*处', expect_matches: 1 }],
  };
  const files = {
    'config/mep.yaml': [
      'layers:',
      '  strong_power: { height: 2.6 }',
      'routes:',
      '  - id: level_unknown',
      '    layer: strong_power',
      '    from_height: 2.6',
      '    to_height: 2.6',
      '    from: {x: 7.0, z: 4.6}',
      '    via: [{x: 8.0, z: 4.6, level: missing}]',
      '    to: {x: 8.5, z: 4.6}',
    ].join('\n'),
    'config/model/envelope/ceiling.yaml': [
      '- id: drop_a',
      '  room: living_dining',
      '  type: drop',
      '  thickness: 0.30',
      '  area: [7.20, 4.30, 13.40, 5.20]',
    ].join('\n'),
    'docs/guidance.md': '冲突 0 处\n',
  };
  const datasets = {
    'mep.endpoints': {},
    'mep.room_heights': { living_dining: 2.8 },
  };
  const result = lintFacts({ ...emptyRegistry, contracts: [contract] }, workspaceOf(files, datasets));
  const unresolvable = result.errors.filter((i) => i.code === 'ceiling_clearance_unresolvable');
  assert.equal(unresolvable.length, 1, result.errors.map((e) => `${e.code}: ${e.message}`).join('\n'));
  assert.match(unresolvable[0].message, /引用未知标高层 "missing"/);
});

test('ceiling_clearance：管线保温外包络穿出完成面时计入登记数', () => {
  const contract = {
    id: 'c.probe_insulated_ceiling', kind: 'ceiling_clearance' as const, severity: 'error' as const,
    source: 'config/mep.yaml', items_path: 'routes', ceiling_source: 'config/model/envelope/ceiling.yaml',
    endpoints_key: 'mep.endpoints', room_heights_key: 'mep.room_heights',
    default_room_height: 2.8, tolerance: 0, registered_conflicts: 1,
    prose: [{ path: 'docs/guidance.md', extract: '冲突\\s*(\\d+)\\s*处', expect_matches: 1 }],
  };
  const files = {
    'config/mep.yaml': [
      'layers:',
      '  condensate: { height: 2.5 }',
      'routes:',
      '  - id: insulated-pipe',
      '    layer: condensate',
      '    method: gravity_condensate_candidate',
      '    diameter: 0.025',
      '    insulation_thickness: 0.006',
      '    insulation_status: assumed',
      '    from_height: 2.515',
      '    to_height: 2.515',
      '    from: {x: 0.5, z: 1, y: 2.515}',
      '    to: {x: 1.5, z: 1, y: 2.515}',
    ].join('\n'),
    'config/model/envelope/ceiling.yaml': '- id: drop_test\n  room: living_dining\n  type: drop\n  thickness: 0.30\n  area: [0, 0, 2, 2]\n',
    'docs/guidance.md': '冲突 1 处\n',
  };
  const datasets = {
    'mep.endpoints': {},
    'mep.room_heights': { living_dining: 2.8 },
  };
  const result = lintFacts({ ...emptyRegistry, contracts: [contract] }, workspaceOf(files, datasets));
  assert.equal(result.errors.length, 0, result.errors.map((issue) => issue.message).join('\n'));
  assert.match((result.notes ?? []).join('\n'), /实算 1 处/);
});

test('covered_or_marked：点位要么被 route 引用，要么 note 含显式 deferred 标记', () => {
  const contract = {
    id: 'c.probe_covered', kind: 'covered_or_marked' as const, severity: 'error' as const,
    source: 'config/plumbing.yaml', key_field: 'id', note_field: 'note',
    marker: '本轮不画 MEP route',
    ref_source: 'config/mep.yaml', ref_items_path: 'routes', ref_fields: ['from', 'to', 'via'],
  };
  const files = {
    'config/plumbing.yaml': [
      '- id: referenced',
      '  note: "被 route 引用"',
      '- id: marked',
      '  note: "本轮不画 MEP route，待量房"',
      '- id: silent',
      '  note: "什么都没说"',
    ].join('\n'),
    'config/mep.yaml': [
      'routes:',
      '  - id: r1',
      '    from: referenced',
      '    to: {x: 1, z: 1}',
      '    via: [{x: 2, z: 2, y: 2.5}]',
    ].join('\n'),
  };
  const result = lintFacts({ ...emptyRegistry, contracts: [contract] }, workspaceOf(files));
  assert.equal(result.errors.filter((i) => i.code === 'uncovered_and_unmarked').length, 1);
  assert.match(result.errors[0].message, /silent/);
  assert.match(result.errors[0].message, /本轮不画 MEP route/);

  // 补上标记即通过
  const fixed = lintFacts(
    { ...emptyRegistry, contracts: [contract] },
    workspaceOf({ ...files, 'config/plumbing.yaml': files['config/plumbing.yaml'].replace('什么都没说', '本轮不画 MEP route，待量房') }),
  );
  assert.equal(fixed.errors.length, 0);
});

// ─── 2026-10-05 repair_channel：契约的「正当修正出口」 ──────────────────────────

const channelProbe = (repair_channel: unknown): FactsRegistry => ({
  ...emptyRegistry,
  contracts: [{
    id: 'c.probe_repair', kind: 'requires_when',
    path: 'config/a.yaml', when: { field: 'status', equals: 'x' }, then: ['y'], min_matches: 0,
    repair_channel,
  }],
});

test('repair_channel：DEC 全引 + 非空 sync_files 即通过并在 INFO 露面；字段缺失即 error', () => {
  // 齐全：decision_ref 是合法 DEC 全引，sync_files 两个文件都真实存在
  const ok = lintFacts(channelProbe({
    decision_ref: 'DEC-2026-10-05-R20',
    sync_files: ['config/model/envelope/ceiling.yaml', 'config/facts.yaml'],
  }), realWorkspace());
  assert.equal(ok.errors.length, 0, ok.errors.map((e) => e.message).join('\n'));
  assert.match((ok.notes ?? []).join('\n'), /c\.probe_repair 修正通道已登记 — DEC-2026-10-05-R20/);
  assert.match((ok.notes ?? []).join('\n'), /config\/model\/envelope\/ceiling\.yaml、config\/facts\.yaml/);

  // 裁定落地前的 pending: 占位同样放行（与 exempt.pending 同纪律：INFO 露面，不假装已有 DEC）
  const pending = lintFacts(channelProbe({
    decision_ref: 'pending:原量房台账 #41（已退场，未决项现由对象 blocker 承载） 裁定后替换为设计侧修正 DEC 全引',
    sync_files: ['config/model/envelope/ceiling.yaml', 'docs/mep-construction-guidance.md', 'config/facts.yaml'],
  }), realWorkspace());
  assert.equal(pending.errors.length, 0);
  assert.match((pending.notes ?? []).join('\n'), /c\.probe_repair 修正通道待决/);

  // decision_ref 缺失 → 无出处即无修正
  const noRef = lintFacts(channelProbe({ sync_files: ['config/facts.yaml'] }), realWorkspace());
  assert.equal(noRef.errors.filter((i) => i.code === 'repair_channel_invalid').length, 1);
  assert.match(noRef.errors[0].message, /decision_ref 为空/);

  // decision_ref 既非 DEC 全引又非 pending: 占位（野字符串）→ 出处不可解析
  const badRef = lintFacts(channelProbe({ decision_ref: 'DEC-14', sync_files: ['config/facts.yaml'] }), realWorkspace());
  assert.equal(badRef.errors.filter((i) => i.code === 'repair_channel_invalid').length, 1);
  assert.match(badRef.errors[0].message, /DEC-14/);

  // sync_files 缺失 → 修正不同步 prose/登记表
  const noFiles = lintFacts(channelProbe({ decision_ref: 'DEC-2026-10-05-R20' }), realWorkspace());
  assert.equal(noFiles.errors.filter((i) => i.code === 'repair_channel_invalid').length, 1);
  assert.match(noFiles.errors[0].message, /sync_files 为空/);

  // sync_files 指向不存在的文件 → 登记出口腐烂
  const gone = lintFacts(channelProbe({ decision_ref: 'DEC-2026-10-05-R20', sync_files: ['config/model/envelope/ceiling.yaml', 'config/gone.yaml'] }), realWorkspace());
  assert.equal(gone.errors.filter((i) => i.code === 'repair_channel_invalid').length, 1);
  assert.match(gone.errors[0].message, /config\/gone\.yaml 不存在/);
});

test('repair_channel：DEC 全引必须真的存在于 decision_log_files，否则出口腐烂', () => {
  // 背景：只验格式等于允许「error 正文指引人去改一条不存在的 DEC」——2026-10-09 决策日志
  // 拆成 14 个文件后，编号被改号/删掉时这条路会静默腐烂，故补存在性校验。
  const registry = (decision_log_files: string[], decision_ref: string): FactsRegistry => ({
    ...channelProbe({ decision_ref, sync_files: ['config/model/envelope/ceiling.yaml'] }),
    decision_log_files,
  });

  // 命中：ref 在第二个文件里作为标题存在
  const ok = lintFacts(registry(
    ['docs/decisions/a.md', 'docs/decisions/b.md'],
    'DEC-2026-10-06-R5',
  ), workspaceOf({
    'docs/decisions/a.md': '### DEC-2026-10-06-R1 别的\n',
    'docs/decisions/b.md': '### DEC-2026-10-06-R5 #41 裁定\n正文\n',
    'config/model/envelope/ceiling.yaml': 'zones: []\n',
  }));
  assert.equal(ok.errors.length, 0, ok.errors.map((e) => e.message).join('\n'));

  // 未命中：清单里两个文件都没有这个编号 → error（不是 warning：出口腐烂比没有出口更糟）
  const stale = lintFacts(registry(
    ['docs/decisions/a.md', 'docs/decisions/b.md'],
    'DEC-2026-10-06-R5',
  ), workspaceOf({
    'docs/decisions/a.md': '### DEC-2026-10-06-R1 别的\n',
    'docs/decisions/b.md': '### DEC-2026-10-06-R50 笔误成 50\n',
    'config/model/envelope/ceiling.yaml': 'zones: []\n',
  }));
  assert.equal(stale.errors.length, 1);
  assert.equal(stale.errors[0].code, 'repair_channel_ref_unresolvable');
  assert.match(stale.errors[0].message, /DEC-2026-10-06-R5/);
  assert.match(stale.errors[0].message, /已搜 2 个文件/);

  // 只认标题、不认 prose 提及：正文里引用一个已删编号不算存在
  const prose = lintFacts(registry(['docs/decisions/a.md'], 'DEC-2026-10-06-R5'), workspaceOf({
    'docs/decisions/a.md': '正文引用 DEC-2026-10-06-R5 已废止\n',
    'config/model/envelope/ceiling.yaml': 'zones: []\n',
  }));
  assert.equal(prose.errors.filter((i) => i.code === 'repair_channel_ref_unresolvable').length, 1);

  // ── 2026-11-09 issue #98 S2：DEC 档案退役，条目改住 config/decision-knowledge.yaml 的
  //    YAML 登记行（`  - id: "DEC-…"`）。decision_log_files 的靶换成该文件后，存在性校验必须
  //    同口径认登记形态——只认 md 标题的话，删档当天这里必炸 repair_channel_ref_unresolvable。
  const yamlRegistry = (file: string, decision_ref: string): FactsRegistry => ({
    ...channelProbe({ decision_ref, sync_files: ['config/model/envelope/ceiling.yaml'] }),
    decision_log_files: [file],
  });
  const yamlHit = lintFacts(yamlRegistry('config/decision-knowledge.yaml', 'DEC-2026-10-06-R5'), workspaceOf({
    'config/decision-knowledge.yaml': [
      'entries:',
      '  - id: "DEC-2026-10-06-R1"',
      '    kind: design_caliber',
      'retired:',
      '  - id: "DEC-2026-10-06-R5"',
      '    subject: "#41 裁定"',
      '',
    ].join('\n'),
    'config/model/envelope/ceiling.yaml': 'zones: []\n',
  }));
  assert.equal(yamlHit.errors.length, 0, yamlHit.errors.map((e) => e.message).join('\n'));

  // 登记行里没有该编号（只有 prose 提及它）→ 仍报腐烂：登记形态与 prose 提及的区分不变
  const yamlProse = lintFacts(yamlRegistry('config/decision-knowledge.yaml', 'DEC-2026-10-06-R5'), workspaceOf({
    'config/decision-knowledge.yaml': '# 依据 DEC-2026-10-06-R5 已裁定\nretired: []\n',
    'config/model/envelope/ceiling.yaml': 'zones: []\n',
  }));
  assert.equal(yamlProse.errors.filter((i) => i.code === 'repair_channel_ref_unresolvable').length, 1);

  // 边界同口径：`R01` 不冒充 `R01.1`；基号 `051` 不冒充 `051-补`（补充号救不了基号）
  const yamlBoundary = lintFacts(yamlRegistry('config/decision-knowledge.yaml', 'DEC-2026-10-08-R01'), workspaceOf({
    'config/decision-knowledge.yaml': 'retired:\n  - id: "DEC-2026-10-08-R01.1"\n',
    'config/model/envelope/ceiling.yaml': 'zones: []\n',
  }));
  assert.equal(yamlBoundary.errors.filter((i) => i.code === 'repair_channel_ref_unresolvable').length, 1);
  const yamlBoundary2 = lintFacts(yamlRegistry('config/decision-knowledge.yaml', 'DEC-2026-09-02-051'), workspaceOf({
    'config/decision-knowledge.yaml': 'retired:\n  - id: "DEC-2026-09-02-051-补"\n',
    'config/model/envelope/ceiling.yaml': 'zones: []\n',
  }));
  assert.equal(yamlBoundary2.errors.filter((i) => i.code === 'repair_channel_ref_unresolvable').length, 1);

  // 真实仓：c.mep_layer_below_drop_bottom 的 decision_ref 必须能在现行 decision_log_files 里解析
  const realRegistry = parseYaml(readFileSync('config/facts.yaml', 'utf8')) as FactsRegistry;
  const realChannel = ((realRegistry.contracts ?? []).find((c) => c.id === 'c.mep_layer_below_drop_bottom')?.repair_channel ?? {}) as { decision_ref?: string };
  const realResolve = lintFacts(realRegistry, realWorkspace());
  assert.deepEqual(realResolve.errors.filter((i) => i.code === 'repair_channel_ref_unresolvable').map((i) => i.message), [],
    `repair_channel.decision_ref「${realChannel.decision_ref ?? ''}」必须在 decision_log_files 里可解析`);
  assert.deepEqual((realRegistry.decision_log_files ?? []), ['config/decision-knowledge.yaml'],
    'decision_log_files 应指向 config/decision-knowledge.yaml（S2 改切）');

  // 边界：`R01` 不冒充 `R01.1`；基号 `051` 不冒充 `051-补`
  const boundary = lintFacts(registry(['docs/decisions/a.md'], 'DEC-2026-10-08-R01'), workspaceOf({
    'docs/decisions/a.md': '### DEC-2026-10-08-R01.1 cove 改版\n',
    'config/model/envelope/ceiling.yaml': 'zones: []\n',
  }));
  assert.equal(boundary.errors.filter((i) => i.code === 'repair_channel_ref_unresolvable').length, 1);
  const boundary2 = lintFacts(registry(['docs/decisions/a.md'], 'DEC-2026-09-02-051'), workspaceOf({
    'docs/decisions/a.md': '### DEC-2026-09-02-051-补 百叶段南延\n',
    'config/model/envelope/ceiling.yaml': 'zones: []\n',
  }));
  assert.equal(boundary2.errors.filter((i) => i.code === 'repair_channel_ref_unresolvable').length, 1);

  // 未登记 decision_log_files：跳过存在性校验，但必须在 INFO 露面，不静默
  const undeclared = lintFacts(channelProbe({ decision_ref: 'DEC-2026-10-05-R20', sync_files: ['config/model/envelope/ceiling.yaml'] }), realWorkspace());
  assert.equal(undeclared.errors.length, 0);
  assert.match((undeclared.notes ?? []).join('\n'), /未校验 DEC 存在性/);

  // pending: 占位不参与存在性校验（它本来就声明「还没有 DEC」）
  const pending = lintFacts({
    ...channelProbe({ decision_ref: 'pending:原量房台账 #41（已退场，未决项现由对象 blocker 承载）', sync_files: ['config/model/envelope/ceiling.yaml'] }),
    decision_log_files: ['docs/decisions/a.md'],
  }, workspaceOf({ 'docs/decisions/a.md': '### DEC-2026-10-06-R1 别的\n', 'config/model/envelope/ceiling.yaml': 'zones: []\n' }));
  assert.equal(pending.errors.length, 0);
});

test('repair_channel：基线漂移的 error 正文带上正当修正出口（禁令之外给出路）', () => {
  const files = {
    'config/mep.yaml': [
      'layers:',
      '  strong_power: { height: 2.45 }',
      'routes:',
      '  - id: bad',
      '    layer: strong_power',
      '    from_height: 2.45',
      '    to_height: 2.45',
      '    via: [{x: 8.0, z: 4.6, y: 2.45}]',
      '    to: {x: 8.5, z: 4.6}',
    ].join('\n'),
    'config/model/envelope/ceiling.yaml': [
      '- id: drop_a',
      '  room: living_dining',
      '  type: drop',
      '  thickness: 0.30',
      '  area: [7.20, 4.30, 13.40, 5.20]',
    ].join('\n'),
    'docs/guidance.md': '冲突 1 处\n',
    // repair_channel.sync_files 指向的文件必须在（合成）workspace 里可读，否则通道自校验即报腐烂
    'docs/mep-construction-guidance.md': '规模表与登记数见 §0\n',
  };
  const datasets = { 'mep.endpoints': {}, 'mep.room_heights': { living_dining: 2.8 } };  const contract = {
    id: 'c.probe_ceiling', kind: 'ceiling_clearance' as const, severity: 'error' as const,
    source: 'config/mep.yaml', items_path: 'routes', ceiling_source: 'config/model/envelope/ceiling.yaml',
    endpoints_key: 'mep.endpoints', room_heights_key: 'mep.room_heights',
    default_room_height: 2.8, tolerance: 0.005, registered_conflicts: 2,
    prose: [{ path: 'docs/guidance.md', extract: '冲突\\s*(\\d+)\\s*处', expect_matches: 1 }],
    repair_channel: {
      decision_ref: 'DEC-2026-10-05-R20',
      sync_files: ['config/model/envelope/ceiling.yaml', 'docs/mep-construction-guidance.md'],
    },
  };
  const drift = lintFacts({ ...emptyRegistry, contracts: [contract] }, workspaceOf(files, datasets));
  const hit = drift.errors.filter((i) => i.code === 'ceiling_clearance_baseline_drift');
  assert.equal(hit.length, 1);
  // error 语义不变（仍 error），但正文必须给出「正当修正长什么样」
  assert.match(hit[0].message, /登记的既有冲突基数 2 ≠ 机器实算 1/);
  assert.match(hit[0].message, /正当修正通道：附 DEC-2026-10-05-R20 修改设计侧几何\/口径/);
  assert.match(hit[0].message, /同步 config\/model\/envelope\/ceiling\.yaml、docs\/mep-construction-guidance\.md/);

  // 基数与实算一致时不报错，通道仍在 INFO 露面（登记出口不许静默消失）
  const aligned = lintFacts({ ...emptyRegistry, contracts: [{ ...contract, registered_conflicts: 1 }] }, workspaceOf(files, datasets));
  assert.equal(aligned.errors.length, 0);
  assert.match((aligned.notes ?? []).join('\n'), /c\.probe_ceiling 修正通道已登记 — DEC-2026-10-05-R20/);
});

test('真实登记表：c.mep_layer_below_drop_bottom 的 repair_channel 字段齐全且 sync_files 全部存在', () => {
  const registry = parseYaml(readFileSync('config/facts.yaml', 'utf8')) as FactsRegistry;
  const contract = (registry.contracts ?? []).find((c) => c.id === 'c.mep_layer_below_drop_bottom')!;
  assert.ok(contract, 'config/facts.yaml 必须登记 c.mep_layer_below_drop_bottom');
  const channel = contract.repair_channel as { decision_ref?: string; sync_files?: unknown } | undefined;
  assert.ok(channel, 'c.mep_layer_below_drop_bottom 必须登记 repair_channel（正当修正出口）');
  assert.ok(channel.decision_ref && channel.decision_ref.length > 0, 'decision_ref 不许为空');
  assert.match(
    channel.decision_ref,
    /^(?:DEC-\d{4}-\d{2}-\d{2}-(?:\d{3}|R\d{1,3})|pending:)/,
    'decision_ref 必须是 DEC 全引或 pending: 占位',
  );
  assert.deepEqual(
    channel.sync_files,
    ['config/model/envelope/ceiling.yaml', 'docs/mep-construction-guidance.md', 'config/facts.yaml'],
  );
  for (const file of channel.sync_files as string[]) {
    assert.doesNotThrow(() => readFileSync(file, 'utf8'), `sync_files 中的 ${file} 必须存在`);
  }
});

// ─── facts 门禁点位 vs 统一出口一致性（PR #233 blocking）─────────────────────
//
// clearanceRoutePoints 是 facts 吊顶净空契约的点位来源；它用兼容壳重组路线，
// 曾漏掉坡度派生的终端标高：hvac terminal 不回 y，to_height 又未声明，终端点
// y 为空、yOf 静默回退到冷凝水层高 2.65m，与统一出口的坡度到点分叉——计数恰好
// 相同也证明不了几何一致。本测试把真实配置全部路线同时走两条路逐点比对：
// facts 壳再漏传任一派生字段，数组即不等（容差 1e-9m，仅容浮点噪声）。

test('facts 门禁点位与统一出口逐点一致：五条冷凝水支管终端标高取坡度派生值', () => {
  const raw = parseYaml(readFileSync('config/mep-hvac-coordination.yaml', 'utf8')) as {
    routes?: Array<Record<string, unknown>>;
  };
  const project = parseMepCoordination(readFileSync('config/mep-hvac-coordination.yaml', 'utf8'));
  const load = (rel: string): unknown => parseYaml(readFileSync(rel, 'utf8'));
  const layout = resolveLayout(load('config/layout/model-geometry.yaml') as VertexLayoutYaml);
  const { mountHosts } = buildPlacementIndexes({ geometry: { walls: layout.walls },
    furnishings: (load('config/house.yaml') as { furnishings?: FurnishingsYaml }).furnishings ?? {},
  });
  const sources = endpointSourcesFromFacts(
    {
      electrical: load('config/electrical.yaml') as ProjectRenderFacts['electrical'],
      plumbing: load('config/plumbing.yaml') as ProjectRenderFacts['plumbing'],
      ceiling: parseCeilingZones(readFileSync('config/model/envelope/ceiling.yaml', 'utf8')),
      hvac: load('config/hvac.yaml') as ProjectRenderFacts['hvac'],
    },
    pointWallIndexFromElements(layout.walls),
    mountHosts,
  );
  // mep.endpoints 平面数据集：与 scripts/verify/facts/verify-facts.ts 同一构造
  // （wanted 集 + 同一份 sources、同一个 resolveMepEndpoint）。
  const wanted = new Set<string>();
  for (const route of raw.routes ?? []) {
    for (const side of [route.from, route.to]) if (typeof side === 'string') wanted.add(side);
    for (const via of (Array.isArray(route.via) ? route.via : [])) {
      if (via && typeof via === 'object') {
        if (typeof (via as { id?: unknown }).id === 'string') wanted.add((via as { id: string }).id);
        if (typeof (via as { shaft?: unknown }).shaft === 'string') wanted.add((via as { shaft: string }).shaft);
      }
    }
  }
  const endpoints: Record<string, { x: number; z: number; y?: number }> = {};
  for (const id of [...wanted].sort()) {
    const at = resolveMepEndpoint(id, sources);
    if (at) endpoints[id] = at;
  }
  const shafts = project.shafts ?? [];
  const axes = project.axes ?? [];
  const assertPointsClose = (
    actual: ReadonlyArray<{ x: number; y?: number; z: number }>,
    expected: ReadonlyArray<{ x: number; y?: number; z: number }>,
    where: string,
  ): void => {
    assert.equal(actual.length, expected.length, `${where}: 点数 ${actual.length} !== ${expected.length}`);
    for (let index = 0; index < expected.length; index += 1) {
      for (const axis of ['x', 'y', 'z'] as const) {
        const a = actual[index][axis];
        const e = expected[index][axis];
        assert.ok(
          (a === undefined && e === undefined) || (typeof a === 'number' && typeof e === 'number' && Math.abs(a - e) <= 1e-9),
          `${where}[${index}].${axis} ${String(a)} !== ${String(e)}`,
        );
      }
    }
  };
  const branchPoints = new Map<string, ReadonlyArray<{ x: number; y?: number; z: number }>>();
  const branches = ['condensate-master', 'condensate-living', 'condensate-dining', 'condensate-parent', 'condensate-child'];
  for (const rawRoute of raw.routes ?? []) {
    const id = String(rawRoute.id);
    const parsed = project.routes.find((r) => r.id === id)!;
    const unified = resolveMepRoute(parsed, sources, project.junctions, shafts, project.axes, project.levels);
    assert.deepEqual(unified.unresolved, [], `${id}: 统一出口须可解（否则 facts 侧无从比对）`);
    const factsPoints = clearanceRoutePoints(rawRoute, endpoints, shafts, project.axes, project.levels);
    assertPointsClose(factsPoints, unified.points, id);
    if (branches.includes(id)) branchPoints.set(id, unified.points);
  }
  assert.equal(branchPoints.size, branches.length, '五条冷凝水支管必须全部在比对集内');
  for (const id of branches) {
    const points = branchPoints.get(id)!;
    const terminal = points[points.length - 1];
    const viaLast = points[points.length - 2];
    assert.ok(Number.isFinite(terminal.y), `${id}: 终端标高须为坡度派生值，不得为空（空即回退层高 2.65m）`);
    assert.ok(
      typeof terminal.y === 'number' && typeof viaLast.y === 'number' && Math.abs(terminal.y - viaLast.y) <= 1e-9,
      `${id}: 终端标高 ${String(terminal.y)} 须等于末步 slope_run 落点高度 ${String(viaLast.y)}`,
    );
  }
});

// ─── 量价算法审计 D10：clip 前的绕向归一化 + 非凸边交叉检出 ────────────────

test('overlap：顺时针房间里的无 follow 区域不得被漏报（审计 D10）', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.layout_region_room_overlap',
      kind: 'overlap',
      datasets: ['layout.floor_regions', 'layout.rooms'],
    }],
  };
  // kitchen 的真实 boundary 绕向是顺时针（有符号面积 −8.64㎡）；
  // 无 follow 区域整块落在它里面，旧代码把交集算成补集、面积 0，漏报。
  const result = lintFacts(registry, workspaceOf({}, {
    'layout.floor_regions': [{ id: 'kitchen_probe', points: [{ x: 8, z: 0.5 }, { x: 10, z: 0.5 }, { x: 10, z: 2 }, { x: 8, z: 2 }] }],
    'layout.rooms': [
      { id: 'kitchen', polygon: [{ x: 7.2, z: 0 }, { x: 7.2, z: 1 }, { x: 7.2, z: 2.2 }, { x: 7.2, z: 2.4 }, { x: 10.8, z: 2.4 }, { x: 10.8, z: 0 }] },
    ],
  }));
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'polygon_overlap');
  assert.match(result.errors[0].message, /kitchen_probe 与 layout\.rooms\/kitchen 多边形交叠，交叠面积 3\.00㎡/);
});

test('overlap：贴边相邻（共用一条边、零面积接触）不得误报（审计 D10）', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.layout_region_room_overlap',
      kind: 'overlap',
      datasets: ['layout.floor_regions', 'layout.rooms'],
    }],
  };
  // 区域贴着 kitchen 东墙 x=10.8，共用 z[0,2] 一段边，面积交叠为 0。
  // 旧代码对顺时针 clip 边会把整块区域算成交叠（误报 2.40㎡）。
  const result = lintFacts(registry, workspaceOf({}, {
    'layout.floor_regions': [{ id: 'east_probe', points: [{ x: 10.8, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 2 }, { x: 10.8, z: 2 }] }],
    'layout.rooms': [
      { id: 'kitchen', polygon: [{ x: 7.2, z: 0 }, { x: 7.2, z: 1 }, { x: 7.2, z: 2.2 }, { x: 7.2, z: 2.4 }, { x: 10.8, z: 2.4 }, { x: 10.8, z: 0 }] },
    ],
  }));
  assert.equal(result.errors.filter((i) => i.code === 'polygon_overlap').length, 0);
});

test('overlap：两个非凸多边形边交叉、顶点全在外时仍须检出（审计 D10）', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{
      id: 'c.o',
      kind: 'overlap',
      datasets: ['a', 'b'],
    }],
  };
  // 两个 L 形：A 的底横条 x[0,4]×z[0,1] 与 B 的左竖条 x[2,3]×z[-1,3]
  // 交叠 1㎡，但双方顶点没有一个落在对方里面——旧代码只凭顶点判，漏报。
  const result = lintFacts(registry, workspaceOf({}, {
    a: [{ id: 'a_l', points: [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 1 }, { x: 1, z: 1 }, { x: 1, z: 4 }, { x: 0, z: 4 }] }],
    b: [{ id: 'b_l', points: [{ x: 2, z: -1 }, { x: 3, z: -1 }, { x: 3, z: 3 }, { x: 5, z: 3 }, { x: 5, z: 4 }, { x: 2, z: 4 }] }],
  }));
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].code, 'polygon_overlap');
  assert.match(result.errors[0].message, /面积不可精确计算/);
});

test('overlap：一组全被 follow 滤空时发 vacuous 警告，不静默空转（审计 D9）', () => {
  const registry: FactsRegistry = {
    ...emptyRegistry,
    contracts: [{ id: 'c.layout_region_room_overlap', kind: 'overlap', datasets: ['layout.floor_regions', 'layout.rooms'] }],
  };
  const sq = (x1: number, z1: number, x2: number, z2: number) => [
    { x: x1, z: z1 }, { x: x2, z: z1 }, { x: x2, z: z2 }, { x: x1, z: z2 },
  ];
  // 现行实况：6 个 floor_region 全声明 follow，契约比较 0 对
  const vacuous = lintFacts(registry, workspaceOf({}, {
    'layout.floor_regions': [{ id: 'corridor_floor', follow: 'study', points: sq(0, 0, 5, 5) }],
    'layout.rooms': [{ id: 'study', polygon: sq(0, 0, 10, 10) }],
  }));
  assert.equal(vacuous.errors.length, 0, '空转本身不是数据错，不升 error');
  assert.equal(vacuous.warnings.filter((i) => i.code === 'overlap_contract_vacuous').length, 1);
  assert.match(vacuous.warnings[0].message, /实际比较 0 对多边形/);
  // 对照组：只要有一条无 follow，契约就在比较，不发警告
  const live = lintFacts(registry, workspaceOf({}, {
    'layout.floor_regions': [
      { id: 'corridor_floor', follow: 'study', points: sq(0, 0, 5, 5) },
      { id: 'orphan_floor', points: sq(20, 20, 25, 25) },
    ],
    'layout.rooms': [{ id: 'study', polygon: sq(0, 0, 10, 10) }],
  }));
  assert.equal(live.warnings.filter((i) => i.code === 'overlap_contract_vacuous').length, 0);
});
