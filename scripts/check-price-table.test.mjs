import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  checkPriceTable, defaultBaseRef, exemptionProblems, EXEMPTIONS_FILE, findJumps, MAX_PRICE_RATIO, META_FILE,
  parseArgs, PRICES_FILE, RATE_FIELDS, ratio, readBase, sha256Hex,
} from './check-price-table.mjs';

const read = (relative) => fs.readFileSync(new URL(`../${relative}`, import.meta.url));
const table = (overrides = {}) => ({
  default: { input: 1, output: 3 },
  m: { input: 2, output: 10, cache_input: 0.2, cache_write: 2.5 },
  ...overrides,
});
const pair = (prices, revision) => {
  const pricesBytes = Buffer.from(JSON.stringify(prices));
  return { pricesBytes, meta: { schema: 2, revision, prices_sha256: sha256Hex(pricesBytes) } };
};

test('仓库里的价格表自洽，豁免清单格式正确，单价字段与 Rust 一致', () => {
  const current = { pricesBytes: read(PRICES_FILE), meta: JSON.parse(read(META_FILE)) };
  assert.deepEqual(checkPriceTable({ current, base: null }), []);
  assert.deepEqual(exemptionProblems(JSON.parse(read(EXEMPTIONS_FILE))), []);
  const rust = /PRICE_RATE_FIELDS: \[&str; 4\] = \[([^\]]+)\]/u.exec(read('src-tauri/src/pricing/schedule.rs').toString('utf8'))[1];
  assert.deepEqual(rust.split(',').map((field) => field.trim().replaceAll('"', '')), RATE_FIELDS);
  assert.equal(MAX_PRICE_RATIO, 5);
});

test('已有型号任一单价变动超过 5 倍即失败，涨跌都算，刚好 5 倍放行', () => {
  const base = pair(table(), 4);
  const check = (m) => checkPriceTable({ current: pair(table({ m }), 5), base });
  assert.deepEqual(check({ input: 10, output: 50, cache_input: 1, cache_write: 12.5 }), []);
  assert.deepEqual(check({ input: 0.4, output: 2, cache_input: 0.04, cache_write: 0.5 }), []);
  const up = check({ input: 2, output: 100, cache_input: 0.2, cache_write: 2.5 });
  assert.equal(up.length, 1);
  assert.match(up[0], /m 的 output 从 10 变成 100，变动 10\.00 倍，超过上限 5 倍/u);
  assert.match(up[0], /price-jump-exemptions\.json 登记/u);
  const down = check({ input: 2, output: 10, cache_input: 0.02, cache_write: 2.5 });
  assert.match(down[0], /m 的 cache_input 从 0\.2 变成 0\.02/u);
  assert.match(check({ input: 0, output: 10, cache_input: 0.2, cache_write: 2.5 })[0], /从 0 变为非 0 或相反/u);
});

test('新增型号不算；删掉的型号按落到的兜底价比；旧价段按 until 认', () => {
  const base = pair(table(), 4);
  assert.deepEqual(checkPriceTable({ current: pair(table({ fresh: { input: 900, output: 9000 } }), 5), base }), []);
  // m 的 output 10 → default 的 3，没超；把 default 改得离谱，已有的 default 自己就超限。
  const { m: _removed, ...withoutM } = table();
  assert.deepEqual(checkPriceTable({ current: pair(withoutM, 5), base }), []);
  const cheapDefault = checkPriceTable({ current: pair({ default: { input: 0.1, output: 3 } }, 5), base });
  assert.deepEqual(cheapDefault.map((problem) => /^(\S+) 的 (\S+)/u.exec(problem).slice(1, 3).join('.')).sort(), ['default.input', 'm.input']);
  assert.match(cheapDefault.find((problem) => problem.startsWith('m ')), /型号被删，落到 default 兜底价/u);

  const withHistory = (old) => table({ m: { input: 2, output: 10, history: [{ until: '2026-08-21T00:00:00Z', input: old }] } });
  const jumps = findJumps(withHistory(5), withHistory(50));
  assert.deepEqual(jumps.map(({ field }) => field), ['history[until=2026-08-21T00:00:00Z].input']);
  // 调价的正常写法：旧价挪进 history，现价在限度内变动。
  assert.deepEqual(findJumps(table(), table({ m: { input: 1, output: 5, cache_input: 0.1, cache_write: 1.25, history: [{ until: '2026-12-01T00:00:00Z', input: 2, output: 10 }] } })), []);
});

test('豁免只放行数值完全一致的那一次变动，登记要写出处', () => {
  const base = pair(table(), 4);
  const current = pair(table({ m: { input: 2, output: 100, cache_input: 0.2, cache_write: 2.5 } }), 5);
  const exemption = { model: 'm', field: 'output', from: 10, to: 100, reason: 'vendor pricing page, 2026-12-01 announcement' };
  assert.deepEqual(checkPriceTable({ current, base, exemptions: [exemption] }), []);
  assert.equal(checkPriceTable({ current, base, exemptions: [{ ...exemption, to: 1000 }] }).length, 1);
  assert.equal(checkPriceTable({ current, base, exemptions: [{ ...exemption, field: 'input' }] }).length, 1);
  assert.deepEqual(exemptionProblems({ exemptions: [exemption] }), []);
  assert.match(exemptionProblems({ exemptions: [{ ...exemption, reason: 'ok' }] })[0], /缺少说明/u);
  assert.match(exemptionProblems({ exemptions: [{ ...exemption, from: '10' }] })[0], /from \/ to 必须是/u);
  assert.match(exemptionProblems({})[0], /缺少 exemptions 数组/u);
});

test('摘要不符、改了内容没加修订号、修订号变小都失败', () => {
  const base = pair(table(), 4);
  const changed = table({ m: { input: 2, output: 11, cache_input: 0.2, cache_write: 2.5 } });
  assert.match(checkPriceTable({ current: pair(changed, 4), base })[0], /内容变了但 revision 还是 4/u);
  assert.match(checkPriceTable({ current: pair(changed, 3), base })[0], /revision 不能变小/u);
  assert.deepEqual(checkPriceTable({ current: pair(table(), 4), base }), []);
  assert.match(checkPriceTable({ current: pair(table(), 4), base, requireNewerRevision: true })[0], /不比已发布的新/u);
  const stale = pair(changed, 5);
  stale.meta.prices_sha256 = base.meta.prices_sha256;
  assert.match(checkPriceTable({ current: stale, base })[0], /prices_sha256 与 src-tauri\/prices\.json 不符/u);
  assert.match(checkPriceTable({ current: { pricesBytes: Buffer.from('{"m":{"input":1,"output":1}}'), meta: { revision: 5 } }, base })[0], /default 兜底条目/u);
  assert.equal(ratio(3, 3), 1);
  assert.equal(ratio(0, 0), 1);
  assert.equal(ratio(0, 1), Number.POSITIVE_INFINITY);
});

test('基准修订从 git 里取：分支取合并基点，main 上取上一个提交，取不到就报错', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'price-table-check-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (prices, revision, message) => {
    const { pricesBytes, meta } = pair(prices, revision);
    fs.mkdirSync(path.join(root, 'src-tauri'), { recursive: true });
    fs.writeFileSync(path.join(root, PRICES_FILE), pricesBytes);
    fs.writeFileSync(path.join(root, META_FILE), JSON.stringify(meta));
    git('add', PRICES_FILE, META_FILE);
    git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  try {
    git('init', '-q', '-b', 'main');
    assert.equal(defaultBaseRef(root), null, '空仓库没有基准');
    const first = commit(table(), 1, 'first');
    assert.equal(defaultBaseRef(root), null, '只有一个提交、没有 origin/main');
    const second = commit(table({ n: { input: 1, output: 1 } }), 2, 'second');
    assert.equal(defaultBaseRef(root), first, '没有 origin/main 时取上一个提交');
    git('update-ref', 'refs/remotes/origin/main', second);
    assert.equal(defaultBaseRef(root), first, '就在 main 的提交上：取上一个提交');
    git('checkout', '-q', '-b', 'feature');
    commit(table({ n: { input: 2, output: 2 } }), 3, 'third');
    assert.equal(defaultBaseRef(root), second, '分支上：取与 origin/main 的合并基点');
    assert.equal(readBase(second, root).meta.revision, 2);
    assert.equal(JSON.parse(readBase(first, root).pricesBytes).n, undefined);
    assert.throws(() => readBase('no-such-ref', root), /解析不了/u);
    git('rm', '-q', '--cached', META_FILE);
    git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--no-verify', '-m', 'drop meta');
    assert.equal(readBase('HEAD', root), null, '那个修订里没有版本信息：只查自洽');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('参数写错要报错', () => {
  const saved = process.env.PRICE_BASE_REF;
  delete process.env.PRICE_BASE_REF;
  try {
    assert.deepEqual(parseArgs([]), { base: null, noBase: false, publish: false });
    assert.deepEqual(parseArgs(['--base', 'origin/prices', '--publish']), { base: 'origin/prices', noBase: false, publish: true });
    assert.throws(() => parseArgs(['--base']), /需要一个 git 引用/u);
    assert.throws(() => parseArgs(['--bsae', 'x']), /未知参数/u);
  } finally {
    if (saved !== undefined) process.env.PRICE_BASE_REF = saved;
  }
});
