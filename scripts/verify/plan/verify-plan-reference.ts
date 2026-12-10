/**
 * `npm run verify:plan-reference`：平面对账校验器入口。
 *
 * 拿装修模型（config/layout/model-geometry.yaml）回头对量房事实
 * `survey/701_plan_reference.yaml`，id 对应住 `survey/701_plan_reference_map.yaml`。
 * 算法在 shared/plan-reference/plan-check.ts，本文件只负责读文件、打印、退出码。
 *
 * 两层分两段输出：
 * - 第一层「参照文件自检」——参照文件自己必须自洽，这一层有 error 即退出码非零；
 * - 第二层「模型对参照」——几何重标完成前是红的，输出即重标的工作清单，有 error 同样非零。
 * 近似房间（entry_garden / elevator_shaft / north_platform）在第二层只出 warning。
 *
 * `--json`：输出 { version, layer1, layer2, counts } 信封（counts.errors / counts.warnings
 * 供 scripts/verify/verify-all.ts 的 countFromReport 解析）。**本 verifier 尚未加入
 * verify:all**，等几何重标完成后再并进去。
 */

import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { runPlanReference, type DiffRow, type PlanIssue, type PlanReferenceReport } from '../../../shared/plan-reference/plan-check.js';
import type { VertexLayoutYaml } from '../../../shared/types.js';

const ROOT = new URL('../../../', import.meta.url);
const read = (rel: string): string => readFileSync(new URL(rel, ROOT), 'utf-8');

function pad(value: string, width: number): string {
  const visual = [...value].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? 2 : 1), 0);
  return value.length >= width && visual >= width ? value : value + ' '.repeat(Math.max(0, width - visual));
}

function table(headers: string[], widths: number[], lines: string[][]): void {
  console.log(`| ${headers.map((h, i) => pad(h, widths[i])).join(' | ')} |`);
  console.log(`|${widths.map((w) => '-'.repeat(w + 2)).join('|')}|`);
  for (const line of lines) console.log(`| ${line.map((cell, i) => pad(cell, widths[i])).join(' | ')} |`);
}

function printIssues(issues: PlanIssue[]): void {
  for (const issue of issues) {
    console.log(`${issue.level === 'error' ? '✗' : '⚠'} [${issue.code}] ${issue.subject}: ${issue.message}`);
  }
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const report: PlanReferenceReport = runPlanReference({
    referenceText: read('survey/701_plan_reference.yaml'),
    mapText: read('survey/701_plan_reference_map.yaml'),
    layoutYaml: load(read('config/layout/model-geometry.yaml')) as VertexLayoutYaml,
    envelopeText: read('config/model/envelope/openings.yaml'),
  });

  if (args.has('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`verify:plan-reference — 模型对量房参照（survey/701_plan_reference.yaml），容差 20mm`);
    console.log('');
    console.log(`第一层：参照文件自检 — ${report.layer1.counts.errors} error(s), ${report.layer1.counts.warnings} warning(s)`);
    printIssues(report.layer1.issues);

    console.log('');
    console.log(`第二层：模型对参照 — ${report.layer2.counts.errors} error(s), ${report.layer2.counts.warnings} warning(s)`);
    console.log('  差异表（差值 = 模型 − 参照，mm；ok = 在容差内）：');
    table(
      ['参照 id', '模型 id', '项', '参照', '模型', '差值', '状态'],
      [22, 30, 12, 9, 9, 9, 7],
      report.layer2.rows.map((r: DiffRow) => [r.refId, r.modelId, r.metric, r.ref, r.model, r.delta, r.status]),
    );
    if (report.layer2.pending.length > 0) {
      console.log('');
      console.log('  模型里还没有（参照 kind: new，不算 error）：');
      for (const line of report.layer2.pending) console.log(`    · ${line}`);
    }
    if (report.layer2.unmapped.length > 0) {
      console.log('');
      console.log('  对不上的 id（映射 null 或未登记，计 error）：');
      table(['类别', '参照 id', '原因'], [10, 22, 60], report.layer2.unmapped.map((u) => [u.kind, u.refId, u.reason]));
    }
    console.log('');
    for (const issue of report.layer2.issues) {
      if (issue.code === 'unmapped') continue;
      console.log(`${issue.level === 'error' ? '✗' : '⚠'} [${issue.code}] ${issue.subject}: ${issue.message}`);
    }
    console.log('');
    console.log(`合计 ${report.counts.errors} error(s), ${report.counts.warnings} warning(s)`);
  }

  if (report.counts.errors > 0) process.exitCode = 1;
}

main();
