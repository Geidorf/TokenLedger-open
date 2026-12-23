import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { checkGroups, checks, checksInGroups, parseCheckArgs, selectSupabaseContainer } from './run-checks.mjs';

const read = (relative) => fs.readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');

test('分组名写错或缺值必须报错，不能变成一步没跑也算通过', () => {
  assert.throws(() => checksInGroups(['wbe']), /未知的门禁分组：wbe/u);
  assert.throws(() => checksInGroups([]), /未知的门禁分组/u);
  assert.throws(() => parseCheckArgs(['--group']), /未知的门禁分组/u);
  assert.throws(() => parseCheckArgs(['--gruop', 'web']), /未知参数/u);
  assert.equal(parseCheckArgs([]).selected, checks);
  assert.deepEqual([...new Set(parseCheckArgs(['--group', 'docs', '--group', 'web']).selected.map(({ group }) => group))], ['docs', 'web']);
});

test('清单里的 npm 脚本与 Node 脚本都真的存在，步骤名不重复', () => {
  const { scripts } = JSON.parse(read('package.json'));
  for (const { label, args, run } of checks) {
    if (run) continue;
    if (args[0] === 'run') assert.ok(scripts[args[1]], `${label}：package.json 没有 ${args[1]}`);
    for (const file of args.filter((arg) => arg.startsWith('scripts/'))) assert.ok(read(file), label);
  }
  assert.equal(new Set(checks.map(({ label }) => label)).size, checks.length);
});

test('关键门禁一条都不能从清单里消失', () => {
  // CI、本机与发布门禁读同一份清单，误删一行会让三处同时失守。
  const { scripts } = JSON.parse(read('package.json'));
  const steps = checks.map(({ group, args = [], env = {}, run }) => {
    const command = args[0] === 'run' ? scripts[args[1]] : args.join(' ');
    return [group, run ? run.name : command, env.TZ].filter(Boolean).join(' | ');
  });
  for (const expected of [
    'docs | --test scripts/check-sensitive-terms.test.mjs',
    'web | node scripts/check-path-length.mjs',
    'web | node scripts/check-architecture.mjs',
    'web | node --test scripts/check-architecture.test.mjs',
    'web | node scripts/check-sensitive-terms.mjs --tree-ratchet docs/architecture/sensitive-terms-baseline.json',
    'web | --test scripts/run-checks.test.mjs',
    'web | tsc --noEmit',
    'web | eslint src --report-unused-disable-directives --max-warnings 0',
    'web | node scripts/run-frontend-tests.mjs',
    'web | node scripts/run-frontend-tests.mjs | Asia/Kathmandu',
    'web | vitest run',
    'web | vitest run | Pacific/Kiritimati',
    'web | vite build',
    'supabase | runSupabaseRegressionGate',
    'rust | cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings',
    'rust | cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1',
    'rust | cargo test --manifest-path src-tauri/Cargo.toml -- --test-threads=1 | Asia/Kathmandu',
  ]) assert.ok(steps.includes(expected), `清单里缺少：${expected}`);
});

test('CI 与发布门禁跑的是这份清单，不需要外部环境的分组一个不漏', () => {
  const ci = read('.github/workflows/ci.yml').replace(/(^|\s)#.*$/gmu, '');
  assert.match(ci, /run: node scripts\/run-checks\.mjs --group docs\n/u);
  assert.match(ci, /run: node scripts\/run-checks\.mjs --group web\n/u);
  assert.match(read('scripts/run-release-checks.mjs'), /checksInGroups\(\['docs', 'web', 'rust'\]\)[\s\S]*checksInGroups\(\['repo'\]\)/u);
  assert.deepEqual(checkGroups, ['docs', 'web', 'supabase', 'rust', 'repo']);
});

test('桌面端到端拆片后，分支保护要求的那个作业在任何一片没通过时都失败', () => {
  const ci = read('.github/workflows/ci.yml');
  const job = (id) => new RegExp(`^  ${id}:\\n((?: {4}.*\\n|\\n)+)`, 'mu').exec(ci)?.[1] ?? '';
  const shards = /shard: \[([\d, ]+)\]/u.exec(job('desktop-e2e-shard'))[1].split(',').length;
  assert.ok(job('desktop-e2e-shard').includes(`--shard=\${{ matrix.shard }}/${shards}\n`));
  const gate = job('desktop-e2e');
  assert.match(gate, /^ {4}name: Desktop Browser E2E \(Playwright\)$/mu);
  assert.match(gate, /^ {4}needs: desktop-e2e-shard$/mu);
  assert.match(gate, /^ {4}if: always\(\)$/mu);
  assert.match(gate, /SHARD_RESULT: \$\{\{ needs\.desktop-e2e-shard\.result \}\}\n\s+run: test "\$SHARD_RESULT" = success/u);
});

test('本机数据库回归与发布门禁读同一份 SQL 清单', () => {
  for (const file of ['scripts/run-checks.mjs', 'scripts/run-supabase-release-gate.mjs']) {
    const source = read(file);
    assert.match(source, /for \(const regression of supabaseRegressions\)/u, file);
    assert.doesNotMatch(source, /_regression\.sql/u, file);
  }
});

test('SQL门禁只在唯一数据库时自动选择，没有候选保持跳过语义', () => {
  assert.equal(selectSupabaseContainer(['other-database', '']), null);
  assert.equal(selectSupabaseContainer(['other-database', 'supabase_db_test']), 'supabase_db_test');
});

test('多个数据库必须显式选择，列表顺序不能改变结果', () => {
  const names = ['supabase_db_user', 'supabase_db_isolated'];
  assert.throws(() => selectSupabaseContainer(names), /多个 Supabase/);
  assert.throws(() => selectSupabaseContainer([...names].reverse()), /多个 Supabase/);
  assert.equal(selectSupabaseContainer(names, 'supabase_db_isolated'), 'supabase_db_isolated');
  assert.equal(selectSupabaseContainer([...names].reverse(), 'supabase_db_isolated'), 'supabase_db_isolated');
});

test('指定库缺失或名称不是Supabase库时不得回退到其他数据库', () => {
  assert.throws(() => selectSupabaseContainer(['supabase_db_user'], 'supabase_db_absent'), /未运行/);
  assert.throws(() => selectSupabaseContainer([], 'supabase_db_isolated'), /未运行/);
  assert.throws(() => selectSupabaseContainer(['other-database'], 'other-database'), /未运行/);
});
