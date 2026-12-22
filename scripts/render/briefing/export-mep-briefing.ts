/**
 * CLI：水电交底图整套导出（npm run export:mep-briefing）。
 *
 * 一条命令：导出最新施工 DXF（复用 scripts/render/dxf/export-dxf.ts 入口，
 * 与 web「导出 DXF」共用 shared/dxf/project-dxf.ts 唯一装配，不复制逻辑）
 * → Python 薄渲染器 render_mep_briefing.py 出分区域 + 分系统中文交底图
 * （PNG + 合并 PDF）→ 默认 tmp/capture/mep-briefing/（过程物不进 git）。
 *
 * 用法：
 *   npm run export:mep-briefing
 *   npm run export:mep-briefing -- --out <dir>            指定输出目录
 *   npm run export:mep-briefing -- --mode region|system|all（默认 all）
 *   npm run export:mep-briefing -- --no-construction     只出交底图，不带对照表与表格章
 *     （默认带对照表与表格章：点位尺寸表/回路表/开关控制表/幕墙橱柜构造/开槽前确认，
 *     尺寸源自 DXF 解算坐标与墙段几何，回路源自 electrical-topology；
 *     走线仍为候选线非放线依据。）
 *   npm run export:mep-briefing -- --style points|full
 *     区域图口径（默认 points 点位图：只画点位中文名+高度+位数与干线
 *     脊柱，支线/跨区过境线/家具底图不画，交底核点位；端到端走线
 *     总览看分系统图。full 为旧全线区域图，逐点串联支线全画。）
 *   npm run export:mep-briefing -- --dxf <path>           跳过导出，渲染已有 DXF
 *   npm run export:mep-briefing -- --dxf <path> --config-root <repo>
 *     跨分支渲染已有 DXF：点位中文名/路线名从 <repo> 的 config 读，
 *     必须指向 DXF 所属分支的仓路径，否则标注与 DXF 不是同一版模型
 *     （高度/位数另以 DXF 点位文字 H/x 为准，不一致会告警）。
 *
 * 与 export:plan 的分工：export:plan 是平面布置示意图（家具层）；
 * 本命令是水电/MEP 交底图（管线+点位中文标注，按区域与分系统）。
 * Python 依赖见 scripts/requirements.txt（ezdxf/matplotlib/pyyaml）；
 * 解释器依次取 $BONTOP_PYTHON、.venv/bin/python、python3。
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

interface Args {
  out: string;
  mode: 'system' | 'region' | 'all';
  style: 'points' | 'full';
  construction: boolean;
  dxf?: string;
  configRoot?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { out: 'tmp/capture/mep-briefing', mode: 'all', style: 'points', construction: true };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--out' && value) {
      args.out = value;
      i += 1;
    } else if (flag === '--dxf' && value) {
      args.dxf = value;
      i += 1;
    } else if (flag === '--config-root' && value) {
      args.configRoot = value;
      i += 1;
    } else if (flag === '--mode' && (value === 'system' || value === 'region' || value === 'all')) {
      args.mode = value;
      i += 1;
    } else if (flag === '--no-construction') {
      args.construction = false;
    } else if (flag === '--construction') {
      args.construction = true;
    } else if (flag === '--style' && (value === 'points' || value === 'full')) {
      args.style = value;
      i += 1;
    } else {
      throw new Error(`未知参数 ${flag}。用法：npm run export:mep-briefing -- [--out <dir>] [--mode system|region|all] [--style points|full] [--no-construction] [--dxf <path>] [--config-root <repo>]`);
    }
  }
  return args;
}

function runStep(step: string, command: string, commandArgs: string[],
                 env: NodeJS.ProcessEnv = process.env): void {
  const result = spawnSync(command, commandArgs, { stdio: 'inherit', env });
  if (result.error) {
    throw new Error(`${step}失败：无法启动 ${command}（${result.error.message}）`);
  }
  if (result.status !== 0) {
    throw new Error(`${step}失败：${command} 退出码 ${result.status}`);
  }
}

function pythonWorks(python: string, env: NodeJS.ProcessEnv): boolean {
  const probe = spawnSync(
    python,
    ['-c', 'import ezdxf, matplotlib, yaml'],
    { stdio: 'pipe', env },
  );
  return probe.status === 0;
}

function resolvePython(): { python: string; env: NodeJS.ProcessEnv } {
  const candidates = [
    process.env.BONTOP_PYTHON,
    existsSync('.venv/bin/python') ? '.venv/bin/python' : undefined,
    'python3',
  ].filter((c): c is string => Boolean(c));
  for (const python of candidates) {
    if (pythonWorks(python, process.env)) return { python, env: process.env };
    // 本机 python 可能禁用 user site（ENABLE_USER_SITE=False），而依赖装在
    // pip --user 目录；把 user site 显式加进 PYTHONPATH 再试一次。
    const site = spawnSync(python, ['-m', 'site', '--user-site'],
                           { encoding: 'utf-8' });
    const userSite = site.stdout?.trim();
    if (userSite && existsSync(userSite)) {
      const env = {
        ...process.env,
        PYTHONPATH: [userSite, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
      };
      if (pythonWorks(python, env)) return { python, env };
    }
  }
  throw new Error(
    '渲染失败：找不到带 ezdxf/matplotlib/pyyaml 的 Python。'
    + '请先建 venv 并装依赖：python3 -m venv .venv && '
    + '.venv/bin/pip install -r scripts/requirements.txt'
    + '（或用 BONTOP_PYTHON 指定解释器）',
  );
}

function gitShortHash(cwd: string): string {
  const git = spawnSync('git', ['rev-parse', '--short', 'HEAD'],
                        { encoding: 'utf-8', cwd });
  return git.status === 0 ? git.stdout.trim() : 'unknown';
}

/**
 * 图面版本注记：模型版本取 config 来源仓（--config-root，默认当前仓）
 * 的 commit；跨分支渲染时工具仓与模型仓不同，两个都标，避免把工具
 * 分支的 commit 误读成模型版本。
 */
function versionLabel(configRoot?: string): string {
  const date = new Date().toISOString().slice(0, 10);
  const toolHash = gitShortHash(process.cwd());
  if (!configRoot) return `${toolHash} · ${date}`;
  const modelHash = gitShortHash(configRoot);
  if (modelHash === toolHash) return `${toolHash} · ${date}`;
  return `模型 ${modelHash} · 工具 ${toolHash} · ${date}`;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  let dxfPath = args.dxf;
  if (!dxfPath) {
    const tsx = existsSync('node_modules/.bin/tsx')
      ? 'node_modules/.bin/tsx'
      : 'tsx';
    runStep('导出 DXF', tsx, ['scripts/render/dxf/export-dxf.ts']);
    dxfPath = 'tmp/capture/house-dxf-export.dxf';
  } else if (!existsSync(dxfPath)) {
    throw new Error(`渲染失败：--dxf 指定的文件不存在：${dxfPath}`);
  }
  let configRoot: string | undefined;
  if (args.configRoot) {
    configRoot = path.resolve(args.configRoot);
    if (!existsSync(path.join(configRoot, 'config', 'electrical.yaml'))) {
      throw new Error(
        `渲染失败：--config-root 不是 bontop-design-log 仓根目录`
        + `（缺 config/electrical.yaml）：${configRoot}`);
    }
  } else if (args.dxf) {
    console.warn(
      'WARNING 渲染已有 DXF 未传 --config-root：点位中文名/路线名读当前仓 '
      + 'config，若 DXF 来自其他分支标注可能不一致；'
      + '请用 --config-root <DXF 所属分支仓路径> 对齐。'
      + '（高度/位数以 DXF 文字为准，不一致会再告警。）');
  }
  const { python, env } = resolvePython();
  runStep('渲染交底图', python, [
    'scripts/render/briefing/render_mep_briefing.py',
    '--dxf', dxfPath,
    '--out', args.out,
    '--mode', args.mode,
    '--style', args.style,
    ...(args.construction ? [] : ['--no-construction']),
    ...(configRoot ? ['--config-root', configRoot] : []),
    '--version-label', versionLabel(configRoot),
  ], env);
  console.log(`水电交底图 -> ${args.out}/（PNG 图集 + 水电交底图.pdf）`);
}

try {
  main();
} catch (error) {
  console.error(`ERROR ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
