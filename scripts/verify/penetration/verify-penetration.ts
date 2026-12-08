import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  makeSpatialReport,
  type SpatialIssue,
} from '../../../shared/spatial-validation.js';
import { runPenetrationChecks, loadAntiPenetrationConfig } from '../../../shared/penetration/registry.js';
import { computeObbShadow } from '../../../shared/penetration/shadow.js';
import { FLOOR_Y } from '../../../shared/render/SceneBuilder.js';
import {
  buildRuntimeScene,
  collectPenetrationObjects,
  loadSceneInputs,
  type SceneInputs,
} from '../../../shared/penetration/scene.js';

/**
 * 防穿模 linter（penetration）入口：两块实体是否占了同一块空间。
 *
 * 与 `verify:spatial` 的分工：本 CLI 只判穿透/净距族规则；声明完整性、墙线拓扑、
 * 运行时权威性、灯具宿主由 verify:spatial 负责。两者共用 `shared/penetration/scene.ts`
 * 的同一份场景采集与 `shared/penetration/rules.ts` 的同一份判定，因此并联期结论一致。
 *
 * CLI 契约与 verify:spatial 逐字一致：`--json` 不含时间戳、issue 按
 * `code/entity/message` 稳定排序；`--out <path>` 缺路径 exit 2；每条 issue 固定
 * `level/code/entity/source/message/evidence`；errors > 0 → exit 1。
 */

const ROOT = path.resolve(import.meta.dirname, '../../..');

function resolveToday(): string {
  const index = process.argv.indexOf('--today');
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  if (value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      console.error('verify:penetration --today requires YYYY-MM-DD');
      process.exitCode = 2;
      return '1970-01-01';
    }
    return value;
  }
  return new Date().toISOString().slice(0, 10);
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const todayStamp = resolveToday();
  const issues: SpatialIssue[] = [];

  let inputs: SceneInputs;
  try {
    inputs = loadSceneInputs();
  } catch (error) {
    // 权威配置读不动时必须红：不能因为拿不到几何就假装没有穿模。
    issues.push({ level: 'error', code: 'scene_inputs_unreadable', entity: 'CONFIG', source: 'config/layout/model-geometry.yaml', message: error instanceof Error ? error.message : String(error), evidence: {} });
    inputs = undefined as unknown as SceneInputs;
  }

  let collected: ReturnType<typeof collectPenetrationObjects> | undefined;
  let penetration: ReturnType<typeof runPenetrationChecks> | undefined;
  let shadowEntries: ReturnType<typeof computeObbShadow> | undefined;
  if (inputs) {
    try {
      const scene = buildRuntimeScene(inputs);
      collected = collectPenetrationObjects(scene, inputs.structuralPaths);
      // 全部穿透规则走注册表：配置声明 severity 下限、豁免与机电参与策略，
      // 与 verify:spatial 共用同一入口，不会各自漂移。
      penetration = runPenetrationChecks(inputs, scene, todayStamp);
      issues.push(...penetration.issues);
      issues.push(...penetration.registryIssues);
      shadowEntries = args.has('--shadow')
        ? computeObbShadow({
            furniture: collected.furnitureEntries,
            relationships: penetration.relationships,
            mepTypes: inputs.config.mep_coordination_types,
            ruleIssues: penetration.issues,
            // 活动包络（shadow-only）：门扇开启弧 / 推拉门开启态 / 家具活动包络，结论只进
            // report.shadow.envelopes，不计入 errors/warnings、不影响退出码。
            envelopes: {
              walls: inputs.layout.walls,
              rooms: inputs.layout.rooms,
              elements: inputs.elements,
              furniture: collected.furnitureEntries,
              targets: [
                ...collected.furnitureEntries,
                ...collected.glassEntries,
                ...collected.ceilings.map((ceiling) => ({ entity: ceiling.id, type: ceiling.type, box: ceiling.box })),
              ],
              config: loadAntiPenetrationConfig().envelopes ?? {},
              dryFloorY: FLOOR_Y,
              mepTypes: inputs.config.mep_coordination_types,
              source: 'config/anti-penetration.yaml + config/layout/ + shared/penetration/envelopes.ts',
            },
          })
        : undefined;
    } catch (error) {
      issues.push({ level: 'error', code: 'scene_build_failed', entity: 'HOUSE_EXPORT', source: 'shared/render/SceneBuilder.ts', message: error instanceof Error ? error.message : String(error), evidence: {} });
    }
  }

  const report = makeSpatialReport(issues.sort((a, b) => a.code.localeCompare(b.code) || a.entity.localeCompare(b.entity) || a.message.localeCompare(b.message)));
  // --shadow：附加「规则判定 vs OBB」对照。只观察不判定——不计入 errors/warnings，不影响退出码。
  const shadow = shadowEntries;

  const output = JSON.stringify({
    version: 1,
    report,
    inputs: inputs
      ? {
        rooms: inputs.layout.rooms.length,
        walls: inputs.layout.walls.length,
        suppressedWalls: [...new Set(inputs.suppressIds)].length,
        placedFurniture: Object.values(inputs.house.furnishings ?? {}).flat().filter((item) => item.x !== undefined || item.z !== undefined || item.wall !== undefined || item.along !== undefined || item.mount !== undefined || item.anchor !== undefined || item.room !== undefined).length,
        runtimeObjects: collected
          ? { furniture: collected.furniture.length, walls: collected.walls.length, glass: collected.glass.length, ceilings: collected.ceilings.length }
          : null,
      }
      : null,
    ...(inputs && inputs.layoutWarnings.length > 0 ? { runtimeWarnings: inputs.layoutWarnings } : {}),
    ...(shadow ? { shadow } : {}),
  }, null, 2);

  if (args.has('--json')) console.log(output);
  else {
    console.log(`Penetration lint: ${report.counts.errors} error(s), ${report.counts.warnings} warning(s), ${report.counts.info} info`);
    if (shadow) {
      const s = shadow.summary;
      console.log(`OBB shadow (observe-only): ${s.candidates} candidate pair(s) → ${s.agree} agree / ${s.falsePositives} false positive / ${s.falseNegatives} false negative; exemption audit ${s.exemptPairsAudited} pair(s), ${s.overBroadExemptions} over-broad`);
      if (shadow.envelopes) {
        const e = shadow.envelopes.summary;
        console.log(`envelope hits: ${e.hits} envelope(s) / ${e.hit_pairs} overlap pair(s) (info-only); ${e.undeclared_types} undeclared type(s) — see report.shadow.envelopes`);
      }
    }
    for (const issue of report.issues) console.log(`${issue.level === 'error' ? '✗' : issue.level === 'warning' ? '⚠' : '·'} [${issue.code}] ${issue.entity}: ${issue.message}`);
  }
  if (args.has('--out')) {
    const outIndex = process.argv.indexOf('--out');
    const target = process.argv[outIndex + 1];
    if (!target || target.startsWith('--')) {
      console.error('verify:penetration --out requires a file path');
      process.exitCode = 2;
    } else {
      writeFileSync(path.resolve(ROOT, target), `${output}\n`);
    }
  }
  if (report.errors.length > 0) process.exitCode = 1;
}

main();
