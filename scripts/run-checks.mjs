// 门禁清单只有这一份：
//   npm run check                                本机全量（全部分组）
//   node scripts/run-checks.mjs --group web      只跑一个分组；CI 的 docs-check 与 frontend-check 就这么调
//   node scripts/run-checks.mjs --list           只列出步骤，不执行
//   npm run check:release                        导入同一份清单，再加发布专用的步骤
// 新增门禁在下面 `checks` 里加一行即可，三处同时生效。

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { changedTrackedFiles, snapshot } from './tracked-files.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const git = process.platform === 'win32' ? 'git.exe' : 'git';

// Supabase 本地容器名前缀，与 supabase/README.md「本地验证」章节保持一致
// （docker exec -i supabase_db_tokenledger psql ...）。
const SUPABASE_CONTAINER_PREFIX = 'supabase_db_';

// 仅收录 supabase/README.md「本地验证」实际执行的回归文件：
// - stats_v2_regression.sql：文件内自带 `\set ON_ERROR_STOP on`，无需额外 -v fixture。
// - custom_date_range_regression.sql：同样自带 ON_ERROR_STOP，无需 fixture。它覆盖
//   custom 起止边界、DST、跨年以及 T10.119 新增的 dailyCosts 当地日键与可信空集。
//   该文件随 dailyCosts 一起进仓库，却一直只在 README 里写「需单独执行」，等于
//   contracts/dashboard-stats-v2.md 的新扩展没有任何自动门禁把关——本轮接进来。
// - quota_snapshot_v2_regression.sql：需要 -v transport_v2_fixture，取自
//   fixtures/quota-provider-v1/transport-v2.json（README 用 jq -c 压缩后传入）。
// supabase/tests/quota_snapshot_regression.sql（v6 历史语义回归）不收录：
// README 明确注明它「检测到 transport v2 时主动跳过，不作为当前数据库门禁」，
// 且不在「本地验证」命令列表内；强行把它当失败门禁与文档描述不一致。
const SUPABASE_REGRESSIONS = [
  {
    file: path.join('supabase', 'tests', 'quota_recovery_regression.sql'),
    fixtureArgs: () => {
      const fixturePath = path.join(root, 'fixtures', 'quota-provider-v1', 'transport-capacity-v1.json');
      return ['-v', `capacity_fixture=${JSON.stringify(JSON.parse(fs.readFileSync(fixturePath, 'utf8')))}`];
    },
  },
  {
    file: path.join('supabase', 'tests', 'quota_snapshot_capacity_regression.sql'),
    fixtureArgs: () => {
      const fixturePath = path.join(root, 'fixtures', 'quota-provider-v1', 'transport-capacity-v1.json');
      return ['-v', `capacity_fixture=${JSON.stringify(JSON.parse(fs.readFileSync(fixturePath, 'utf8')))}`];
    },
  },
  { file: path.join('supabase', 'tests', 'stats_v2_regression.sql') },
  { file: path.join('supabase', 'tests', 'custom_date_range_regression.sql') },
  {
    file: path.join('supabase', 'tests', 'quota_snapshot_v2_regression.sql'),
    fixtureArgs: () => {
      const fixturePath = path.join(root, 'fixtures', 'quota-provider-v1', 'transport-v2.json');
      const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
      return ['-v', `transport_v2_fixture=${JSON.stringify(fixture)}`];
    },
  },
  {
    file: path.join('supabase', 'tests', 'quota_snapshot_v3_regression.sql'),
    fixtureArgs: () => {
      const read = (name) => JSON.stringify(JSON.parse(
        fs.readFileSync(path.join(root, 'fixtures', 'quota-provider-v1', name), 'utf8'),
      ));
      return [
        '-v', `transport_v3_fixture=${read('transport-v3.json')}`,
        '-v', `currency_fixture=${read('currency-v1.json')}`,
      ];
    },
  },
];

export function selectSupabaseContainer(names, requested) {
  const candidates = names.filter((name) => name.startsWith(SUPABASE_CONTAINER_PREFIX));
  if (requested) {
    if (!candidates.includes(requested)) throw new Error(`指定的 SQL 测试容器未运行：${requested}`);
    return requested;
  }
  if (candidates.length > 1) {
    throw new Error('检测到多个 Supabase 数据库；请用 SUPABASE_TEST_CONTAINER 明确指定隔离测试容器。');
  }
  return candidates[0] ?? null;
}

export function detectSupabaseContainer() {
  const requested = process.env.SUPABASE_TEST_CONTAINER?.trim();
  const result = spawnSync('docker', ['ps', '--format', '{{.Names}}'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 20_000,
  });
  if (result.error || result.status !== 0 || !result.stdout) {
    if (requested) throw new Error('无法确认指定的 SQL 测试容器；Docker 查询失败或没有运行中的容器。');
    return null;
  }
  return selectSupabaseContainer(result.stdout.split('\n').map((name) => name.trim()), requested);
}

// 冒烟测试专用：不做 docker 检测，直接返回给定容器名，便于验证执行逻辑本身。
export function runSupabaseRegressionAgainst(container) {
  console.log(`  容器: ${container}`);
  for (const regression of SUPABASE_REGRESSIONS) {
    const absolutePath = path.join(root, regression.file);
    const sql = fs.readFileSync(absolutePath, 'utf8');
    const extraArgs = regression.fixtureArgs ? regression.fixtureArgs() : [];
    console.log(`  -> ${regression.file}`);
    const result = spawnSync(
      'docker',
      ['exec', '-i', container, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres', ...extraArgs],
      {
        cwd: root,
        env: process.env,
        input: sql,
        stdio: ['pipe', 'inherit', 'inherit'],
      },
    );
    if (result.error || result.status !== 0) {
      return result;
    }
  }
  return { status: 0 };
}

export function runSupabaseRegressionGate() {
  let container;
  try {
    container = detectSupabaseContainer();
  } catch (error) {
    console.error(error.message);
    return { status: 1, error };
  }
  if (!container) {
    console.log(
      '\x1b[33m%s\x1b[0m',
      'SKIP: Supabase 回归未执行（未检测到本地容器）——契约类改动合入前必须手工执行',
    );
    return { status: 0 };
  }
  return runSupabaseRegressionAgainst(container);
}

const npmStep = (group, label, script, env) => ({ group, label, command: npm, args: ['run', script], env });
const nodeStep = (group, label, ...args) => ({ group, label, command: process.execPath, args });

// objc 0.2 在目标 crate 里展开旧写法 cfg(feature = "cargo-clippy")；声明这个依赖自带的取值，其余警告照样拒绝。
const CLIPPY_ENV = {
  RUSTFLAGS: [process.env.RUSTFLAGS, '--check-cfg=cfg(feature,values("cargo-clippy"))'].filter(Boolean).join(' '),
};

/**
 * 分组：
 * - docs：纯 Node、不需要 npm ci；
 * - web：需要 npm ci，跑在 Linux 上；
 * - supabase：本机有容器才跑，CI 与发布门禁用 run-supabase-release-gate.mjs；
 * - rust：CI 在 macOS / Windows 的独立 job 里跑；
 * - repo：工作区空白错误，CI 的干净 checkout 上没有意义。
 *
 * 排序：便宜的在前，一个分组遇到第一条失败就停。
 */
export const checks = [
  nodeStep('docs', 'collaboration documents', 'scripts/check-docs.mjs'),
  // JEID-38：run 健康探针的契约。CI 上没有 multica CLI 时它退化为 unknown/退出码 2，只有夹具会判 stalled。
  npmStep('docs', 'run health probe tests', 'test:run-health'),
  nodeStep('docs', 'sensitive term matcher tests', '--test', 'scripts/check-sensitive-terms.test.mjs'),

  npmStep('web', 'version consistency', 'version:check'),
  npmStep('web', 'version consistency tests', 'test:version'),
  npmStep('web', 'version bump tests', 'test:version-bump'),
  // 超长路径会让 Windows runner 在 checkout 阶段就失败，必须比编译型检查更早给出可读的原因。
  npmStep('web', 'tracked path length', 'check:paths'),
  npmStep('web', 'tracked path length tests', 'test:paths'),
  npmStep('web', 'architecture layering', 'check:architecture'),
  npmStep('web', 'architecture layering tests', 'test:architecture'),
  npmStep('web', 'workflow run syntax', 'check:workflows'),
  npmStep('web', 'workflow run syntax tests', 'test:workflows'),
  nodeStep('web', 'gate list and SQL container selection tests', '--test', 'scripts/run-checks.test.mjs'),
  npmStep('web', 'hardcoded copy ratchet', 'check:copy'),
  npmStep('web', 'hardcoded copy ratchet tests', 'test:copy'),
  npmStep('web', 'unused exports', 'check:exports'),
  npmStep('web', 'unused exports tests', 'test:exports'),
  npmStep('web', 'sensitive terms ratchet', 'check:sensitive'),
  npmStep('web', 'effective token rule', 'check:tokens'),
  npmStep('web', 'effective token rule tests', 'test:tokens'),
  npmStep('web', 'tauri command wiring', 'check:tauri-commands'),
  npmStep('web', 'tauri command wiring tests', 'test:tauri-commands'),
  npmStep('web', 'commit subject rule tests', 'test:commit-message'),
  npmStep('web', 'tracked file snapshot helper', 'test:tracked-files'),
  npmStep('web', 'native window probe contract', 'test:native:contract'),
  npmStep('web', 'brand asset consistency', 'icons:check'),
  npmStep('web', 'brand generator tests', 'test:icons'),
  npmStep('web', 'Android widget preview assets', 'check:android:widget-previews'),
  npmStep('web', 'Android widget preview contract tests', 'test:widget-previews'),
  npmStep('web', 'release readiness rule tests', 'test:release-readiness'),
  npmStep('web', 'release artifact scan tests', 'test:release-artifact'),
  npmStep('web', 'release manifest tests', 'test:release-manifest'),
  npmStep('web', 'release security tests', 'test:release-security'),
  nodeStep('web', 'unsigned asset upload tests', '--test', 'scripts/upload-unsigned-assets.test.mjs'),
  npmStep('web', 'TypeScript', 'typecheck'),
  // e2e 规格也 import 应用代码：组件签名一变，只有这一步会红。
  npmStep('web', 'e2e TypeScript', 'typecheck:e2e'),
  npmStep('web', 'ESLint (react-hooks)', 'lint'),
  npmStep('web', 'frontend contracts', 'test:frontend'),
  npmStep('web', 'frontend unit tests (vitest)', 'test:unit'),
  npmStep('web', 'frontend production build', 'build:web'),
  nodeStep('web', 'chart bundle budget', 'scripts/check-bundle-budget.mjs'),
  // 今日/本周/本月按本地零点切分是高频事故区：在 UTC+14（日期已翻页）与 +05:45（非整点偏移）下重跑，
  // 避免只在宿主时区「碰巧正确」（T10.317）。
  npmStep('web', 'frontend unit tests (TZ=Pacific/Kiritimati)', 'test:unit', { TZ: 'Pacific/Kiritimati' }),
  npmStep('web', 'frontend contracts (TZ=Asia/Kathmandu)', 'test:frontend', { TZ: 'Asia/Kathmandu' }),

  { group: 'supabase', label: 'Supabase SQL regression', run: runSupabaseRegressionGate },

  npmStep('rust', 'Rust fmt check', 'lint:rust:fmt'),
  npmStep('rust', 'Rust clippy', 'lint:rust:clippy', CLIPPY_ENV),
  npmStep('rust', 'Rust tests', 'test:rust'),
  // chrono 的 Local 在 unix 上尊重 TZ，与 CI rust-test 一致地用非整点时区再跑一遍。
  npmStep('rust', 'Rust tests (TZ=Asia/Kathmandu)', 'test:rust', { TZ: 'Asia/Kathmandu' }),

  { group: 'repo', label: 'unstaged whitespace errors', command: git, args: ['diff', '--check'] },
  { group: 'repo', label: 'staged whitespace errors', command: git, args: ['diff', '--cached', '--check'] },
];

export const checkGroups = [...new Set(checks.map((check) => check.group))];

/** 按分组名取步骤；名字写错必须报错，否则会变成「一步没跑也算通过」。 */
export function checksInGroups(groups) {
  const unknown = groups.filter((group) => !checkGroups.includes(group));
  if (groups.length === 0 || unknown.length > 0) {
    throw new Error(`未知的门禁分组：${unknown.join('、') || '（空）'}；可选：${checkGroups.join('、')}`);
  }
  return checks.filter((check) => groups.includes(check.group));
}

function runCheck({ command, args, env, run }) {
  if (run) return run();
  return spawnSync(command, args, {
    cwd: root,
    env: env ? { ...process.env, ...env } : process.env,
    stdio: 'inherit',
    shell: process.platform === 'win32' && command.endsWith('.cmd'),
  });
}

/** 依次执行，遇到第一条失败停下；跑完再核对受跟踪文件没被门禁改动。返回进程退出码。 */
export function runChecks(selected, title) {
  const inActions = process.env.GITHUB_ACTIONS === 'true';
  const before = snapshot(root);
  let failure = null;

  for (const check of selected) {
    console.log(inActions ? `::group::${check.label}` : `\n==> ${check.label}`);
    const startedAt = Date.now();
    const result = runCheck(check);
    if (inActions) console.log('::endgroup::');
    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    if (result.error || result.status !== 0) {
      failure = result.error
        ? `${check.label} could not start: ${result.error.message}`
        : `${check.label} failed with exit code ${result.status}.`;
      console.error(`${inActions ? '::error::' : '\n'}${failure}`);
      break;
    }
    console.log(`ok ${check.label} (${seconds}s)`);
  }

  const mutations = changedTrackedFiles(before, snapshot(root));
  if (mutations.length > 0) {
    console.error(`\n${title} modified tracked files:\n${mutations.map((file) => `  - ${file}`).join('\n')}`);
    return 1;
  }
  if (failure) return 1;
  console.log(`\n${title}: all ${selected.length} checks passed; tracked files are unchanged.`);
  return 0;
}

/** 解析 `--group <名字>`（可重复）与 `--list`。 */
export function parseCheckArgs(argv) {
  const groups = [];
  let list = false;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--list') list = true;
    else if (argv[index] === '--group') groups.push(argv[index += 1] ?? '');
    else throw new Error(`未知参数：${argv[index]}`);
  }
  return { list, selected: groups.length > 0 ? checksInGroups(groups) : checks };
}

// 只在直接执行本脚本时才跑流水线；被测试、判据或发布门禁 import 时不触发。
const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  try {
    const { list, selected } = parseCheckArgs(process.argv.slice(2));
    if (list) for (const check of selected) console.log(`${check.group}\t${check.label}`);
    else process.exitCode = runChecks(selected, 'Check pipeline');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
