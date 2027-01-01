import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  checkPriceTable, defaultBaseRef, effectiveRates, exemptionProblems, EXEMPTIONS_FILE, findJumps, MAX_PRICE_RATIO, META_FILE,
  parseArgs, PRICES_FILE, RATE_FIELDS, ratesForRecord, ratio, readBase, sha256Hex, untilMs,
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
  assert.match(up[0], /m 的 output 实际生效的单价从 10 变成 100，变动 10\.00 倍，超过上限 5 倍/u);
  assert.match(up[0], /price-jump-exemptions\.json 登记/u);
  const down = check({ input: 2, output: 10, cache_input: 0.02, cache_write: 2.5 });
  assert.match(down[0], /m 的 cache_input 实际生效的单价从 0\.2 变成 0\.02/u);
  assert.match(check({ input: 0, output: 10, cache_input: 0.2, cache_write: 2.5 })[0], /从 0 变为非 0 或相反/u);
});

test('规整后重复或带首尾空白的型号键不收：客户端会挑其中一个来用，逐键比价看不出来', () => {
  const hundredfold = { input: 200, output: 1000, cache_input: 20, cache_write: 250 };
  const spaced = checkPriceTable({ current: pair(table({ 'm ': hundredfold }), 5), base: pair(table(), 4) });
  assert.equal(spaced.length, 2);
  assert.match(spaced[0], /带首尾空白/u);
  assert.match(spaced[1], /同一个型号/u);
  const cased = checkPriceTable({ current: pair(table({ M: hundredfold }), 5), base: pair(table(), 4) });
  assert.equal(cased.length, 1);
  assert.match(cased[0], /同一个型号/u);
  // 没有基准（首次发布）时同样要查。
  assert.equal(checkPriceTable({ current: pair(table({ M: hundredfold }), 1), base: null }).length, 1);
  // 与客户端同一套首尾空白：U+0085（JS 的 trim 不认）与 U+FEFF（Rust 的 trim 不认）两端都拒收。
  for (const edge of ['\u0085', '\uFEFF', '\u00A0', '\u3000']) {
    assert.equal(checkPriceTable({ current: pair(table({ [`m${edge}`]: hundredfold }), 5), base: pair(table(), 4) }).length, 2, JSON.stringify(edge));
  }
  // 大小写只折 ASCII：非 ASCII 字母大小写不同的两个键，客户端当作两个型号，这里也不算重名。
  assert.deepEqual(checkPriceTable({ current: pair(table({ 'é': hundredfold, 'É': hundredfold }), 5), base: pair(table(), 4) }), []);
});

test('新增型号不算；删型号必须逐个登记，登记后不再按 default 比', () => {
  const base = pair(table(), 4);
  assert.deepEqual(checkPriceTable({ current: pair(table({ fresh: { input: 900, output: 9000 } }), 5), base }), []);
  // m 落到 default 的价都在 5 倍以内，但客户端实际可能落到所属工具的兜底键而不是 default，
  // 判据不推断落点：没登记就失败。
  const { m: _removed, ...withoutM } = table();
  const unregistered = checkPriceTable({ current: pair(withoutM, 5), base });
  assert.equal(unregistered.length, 1);
  assert.match(unregistered[0], /^m 被从价格表里删掉了/u);
  assert.match(unregistered[0], /removedModels 登记/u);
  const removedModels = [{ model: 'm', reason: '记录改按 default 计价，价差在上限内' }];
  assert.deepEqual(checkPriceTable({ current: pair(withoutM, 5), base, removedModels }), []);
  // 登记只放行被删的那个型号；default 自己改得离谱照样失败。
  const cheapDefault = checkPriceTable({ current: pair({ default: { input: 0.1, output: 3 } }, 5), base, removedModels });
  assert.deepEqual(
    cheapDefault.map((problem) => /^(\S+) 的 (\w+)/u.exec(problem).slice(1, 3).join('.')).sort(),
    ['default.cache_input', 'default.cache_write', 'default.input'],
  );
  assert.deepEqual(exemptionProblems({ exemptions: [], removedModels: [{ model: 'm' }] }).length, 1);
  assert.deepEqual(exemptionProblems({ exemptions: [], removedModels: 'm' }).length, 1);
});

test('JS 这份计价规则与 Rust 用同一批样例对照', () => {
  const { cases } = JSON.parse(read('src-tauri/src/pricing/tests/effective_rates_cases.json'));
  assert.ok(cases.length >= 20);
  for (const { name, entry, at, prompt_tokens: promptTokens, rates } of cases) {
    assert.deepEqual(ratesForRecord(entry, at === null ? null : Date.parse(at), promptTokens), rates, name);
  }
  // Rust 那边读的是同一份文件，测试名写在判据文件头里，改名要两边同改。
  assert.match(read('src-tauri/src/pricing/tests/effective_rates_shared_cases.rs').toString('utf8'), /include_str!\("effective_rates_cases\.json"\)[\s\S]*fn effective_rates_match_the_shared_cases/u);
  assert.deepEqual(effectiveRates(null), { input: 1, output: 3, cache_input: 0.1, cache_write: 1.25 });
});

test('删掉一项单价后回落到推导价，按实际生效的价比', () => {
  // 评审给的反例：只删掉值为 30 的 cache_input，读价实际变成输入价 30 × 0.1 = 3。
  const before = table({ m: { input: 30, output: 60, cache_input: 30, cache_write: 30 } });
  const after = table({ m: { input: 30, output: 60, cache_write: 30 } });
  const problems = checkPriceTable({ current: pair(after, 5), base: pair(before, 4), requireNewerRevision: true });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /m 的 cache_input 实际生效的单价从 30 变成 3，变动 10\.00 倍/u);
  // 删写价：30 → 30 × 1.25 = 37.5，在限度内。
  assert.deepEqual(findJumps(before, table({ m: { input: 30, output: 60, cache_input: 30 } })), []);
  // 反过来，补上一项离推导价很远的单价同样算。
  assert.deepEqual(findJumps(after, before).map(({ field, from, to }) => [field, from, to]), [['cache_input', 3, 30]]);
  // 删输入价：输入落到内置缺省 1，缓存读写价跟着推导。
  assert.deepEqual(
    findJumps(table({ m: { input: 30, output: 60 } }), table({ m: { output: 60 } })).map(({ field }) => field),
    ['input', 'cache_input', 'cache_write'],
  );
});

test('空闲时段折扣也按实际生效的价比', () => {
  const rule = { since: '2026-08-16T16:00:00Z', multiplier: 0.5, peak_hours_utc: [[1, 4]], holidays: [] };
  const rates = { input: 30, output: 60, cache_input: 3, cache_write: 30 };
  const withRule = (change) => table({ m: { ...rates, off_peak: { ...rule, ...change } } });
  const fields = (before, after) => findJumps(before, after).map(({ field }) => field);
  assert.deepEqual(fields(table({ m: rates }), withRule({})), []);
  // 倍率的小数点错一位。
  assert.deepEqual(fields(withRule({}), withRule({ multiplier: 0.05 })), ['input', 'output', 'cache_input', 'cache_write']);
  assert.deepEqual(fields(table({ m: rates }), withRule({ multiplier: 0.05 })), ['input', 'output', 'cache_input', 'cache_write']);
  // 倍率没变、时段变了：同一刻可能从高峰变成空闲。
  assert.deepEqual(fields(withRule({ multiplier: 0.1 }), withRule({ multiplier: 0.1 })), []);
  assert.equal(fields(withRule({ multiplier: 0.1 }), withRule({ multiplier: 0.1, peak_hours_utc: [[2, 4]] })).length, 8);
  const broken = checkPriceTable({ current: pair(withRule({ since: 'soon' }), 1) });
  assert.match(broken.join('\n'), /m 的 off_peak 缺少 since/u);
});

test('新增、移动、删除旧价段都按各时段实际生效的价比', () => {
  const plain = table({ m: { input: 30, output: 60, cache_input: 3, cache_write: 37.5 } });
  const segment = (until, input) => ({ until, input });
  const withHistory = (...history) => table({ m: { input: 30, output: 60, cache_input: 3, cache_write: 37.5, history } });

  // 评审给的反例：给输入价 30 的型号新增一段输入价 300 的旧价，那段时间的记录贵了十倍。
  const added = checkPriceTable({ current: pair(withHistory(segment('2026-08-21T00:00:00Z', 300)), 5), base: pair(plain, 4), requireNewerRevision: true });
  assert.equal(added.length, 1);
  assert.match(added[0], /m 的 input（早于 2026-08-21T00:00:00Z 的记录） 实际生效的单价从 30 变成 300/u);

  // 行内意见：删掉一段旧价，那段时间的记录改用现价，历史估算放大 100 倍。
  const removed = findJumps(withHistory(segment('2026-08-21T00:00:00Z', 0.3)), plain);
  assert.deepEqual(removed.map(({ field, from, to, ratio: times, where }) => [field, from, to, Math.round(times), where]), [
    ['input', 0.3, 30, 100, '早于 2026-08-21T00:00:00Z 的记录'],
  ]);

  // 移动分界点：8 月 21 日到 10 月 1 日之间的记录从现价 30 变成旧价 300。
  const moved = findJumps(withHistory(segment('2026-08-21T00:00:00Z', 300)), withHistory(segment('2026-10-01T00:00:00Z', 300)));
  assert.deepEqual(moved.map(({ field, from, to, where }) => [field, from, to, where]), [['input', 30, 300, '2026-08-21T00:00:00Z 起的记录']]);

  // 改旧价段里的数值、在两段之间插一段，同样认得出来。
  assert.deepEqual(findJumps(withHistory(segment('2026-08-21T00:00:00Z', 5)), withHistory(segment('2026-08-21T00:00:00Z', 50))).map(({ field, from, to }) => [field, from, to]), [['input', 5, 50]]);
  const inserted = findJumps(
    withHistory(segment('2026-03-01T00:00:00Z', 20), segment('2026-09-01T00:00:00Z', 25)),
    withHistory(segment('2026-03-01T00:00:00Z', 20), segment('2026-06-01T00:00:00Z', 2500), segment('2026-09-01T00:00:00Z', 25)),
  );
  assert.deepEqual(inserted.map(({ from, to, where }) => [from, to, where]), [[25, 2500, '2026-03-01T00:00:00Z 起的记录']]);

  // 调价的正常写法：旧价挪进 history，现价在限度内变动，各时段的价都没有超限。
  assert.deepEqual(findJumps(table(), table({ m: { input: 1, output: 5, cache_input: 0.1, cache_write: 1.25, history: [{ until: '2026-12-01T00:00:00Z', input: 2, output: 10, cache_input: 0.2, cache_write: 2.5 }] } })), []);
  // 旧价段没写的字段沿用现价：现价超限时，那一段跟着超限，只报一次。
  assert.equal(findJumps(withHistory(segment('2026-08-21T00:00:00Z', 30)), table({ m: { input: 30, output: 600, cache_input: 3, cache_write: 37.5, history: [segment('2026-08-21T00:00:00Z', 30)] } })).length, 1);
  // until 写得客户端认不出来：那一段不生效，判据单独报出来。
  const badUntil = checkPriceTable({ current: pair(withHistory(segment('2026-08-21', 300)), 5), base: pair(plain, 4) });
  assert.equal(badUntil.length, 1);
  assert.match(badUntil[0], /until 不是 RFC 3339 时间/u);
  // 两个只差不到一毫秒的分界点：JS 会并成一个点而漏掉夹在中间的 300，所以超出毫秒精度的写法直接拒绝。
  const subMs = checkPriceTable({
    current: pair(withHistory(segment('2026-12-20T00:00:00Z', 30), segment('2026-12-20T00:00:00.0001Z', 300)), 5),
    base: pair(plain, 4),
  });
  assert.equal(subMs.length, 1);
  assert.match(subMs[0], /秒的小数超过三位/u);
  // 首次发布没有基准：当前表自身的写法照样要查。
  const firstPublish = checkPriceTable({ current: pair(withHistory(segment('2026-12-20T00:00:00.0001Z', 300)), 1), base: null });
  assert.equal(firstPublish.length, 1);
  assert.match(firstPublish[0], /秒的小数超过三位/u);
  assert.equal(untilMs({ until: '2026-12-20T00:00:00.123Z' }), Date.parse('2026-12-20T00:00:00.123Z'));
});

test('分档阈值与倍率的变化按各档实际生效的价比', () => {
  const tiered = (...tiers) => table({ m: { input: 2, output: 10, cache_input: 0.2, cache_write: 2.5, tiers } });
  const tier = (above, factor) => ({ above_prompt_tokens: above, multipliers: { input: factor, output: factor, cache_input: factor, cache_write: factor } });
  // 倍率 2 → 20：长上下文档贵了十倍。
  const raised = findJumps(tiered(tier(200000, 2)), tiered(tier(200000, 20)));
  assert.deepEqual(raised.map(({ field }) => field), RATE_FIELDS);
  assert.equal(raised[0].where, '提示长度超过 200000');
  assert.deepEqual([raised[0].from, raised[0].to], [4, 40]);
  // 新增或删除一档十倍的加价。
  assert.equal(findJumps(tiered(), tiered(tier(200000, 10))).length, 4);
  assert.equal(findJumps(tiered(tier(200000, 10)), tiered()).length, 4);
  // 阈值从 200000 降到 1000：两个阈值之间的请求多了十倍加价。
  assert.equal(findJumps(tiered(tier(200000, 10)), tiered(tier(1000, 10)))[0].where, '提示长度超过 1000');
  // 旧价段自带的分档也在比较范围里。
  const segmentTiers = (factor) => table({ m: { input: 2, output: 10, cache_input: 0.2, cache_write: 2.5, history: [{ until: '2026-08-21T00:00:00Z', tiers: [tier(100000, factor)] }] } });
  assert.equal(findJumps(segmentTiers(2), segmentTiers(20))[0].where, '早于 2026-08-21T00:00:00Z 的记录，提示长度超过 100000');
  // 限度内的调整放行：倍率 2 → 4，阈值挪动。
  assert.deepEqual(findJumps(tiered(tier(200000, 2)), tiered(tier(272000, 4))), []);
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
    // 基准读坏了不是「没有基准」：缺文件、版本信息解析不了都抛错，不返回空基准。
    const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false'];
    fs.writeFileSync(path.join(root, META_FILE), '{"schema": 2, "revision": ');
    git('add', META_FILE);
    git(...identity, 'commit', '-q', '--no-verify', '-m', 'broken meta');
    assert.throws(() => readBase('HEAD', root), /prices\.meta\.json 不是合法 JSON/u);
    git('rm', '-q', '--cached', META_FILE);
    git(...identity, 'commit', '-q', '--no-verify', '-m', 'drop meta');
    assert.throws(() => readBase('HEAD', root), /读不到 src-tauri\/prices\.meta\.json[\s\S]*--no-base/u);
    git('rm', '-q', '--cached', PRICES_FILE);
    git(...identity, 'commit', '-q', '--no-verify', '-m', 'drop prices');
    assert.throws(() => readBase('HEAD', root), /读不到 src-tauri\/prices\.json/u);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('基准的修订号无效、摘要不符或表解析不了，都不能当作通过', () => {
  const current = pair(table({ m: { input: 2, output: 11, cache_input: 0.2, cache_write: 2.5 } }), 5);
  const base = pair(table(), 4);
  assert.deepEqual(checkPriceTable({ current, base, requireNewerRevision: true }), []);
  for (const revision of [undefined, null, '4', 0, -1, 1.5]) {
    const broken = { pricesBytes: base.pricesBytes, meta: { ...base.meta, revision } };
    const problems = checkPriceTable({ current, base: broken, requireNewerRevision: true });
    assert.equal(problems.length, 1, String(revision));
    assert.match(problems[0], /基准修订的 revision 无效/u);
  }
  assert.match(checkPriceTable({ current, base: { pricesBytes: base.pricesBytes, meta: {} } })[0], /基准修订的 revision 无效/u);
  assert.match(checkPriceTable({ current, base: { pricesBytes: base.pricesBytes, meta: { revision: 4, prices_sha256: 'stale' } } })[0], /基准修订的 prices_sha256 与它的价格表不符/u);
  const unparseable = Buffer.from('{"default": ');
  assert.match(checkPriceTable({ current, base: { pricesBytes: unparseable, meta: { revision: 4, prices_sha256: sha256Hex(unparseable) } } })[0], /基准修订的价格表无法解析/u);
  const noDefault = Buffer.from('[]');
  assert.match(checkPriceTable({ current, base: { pricesBytes: noDefault, meta: { revision: 4, prices_sha256: sha256Hex(noDefault) } } })[0], /基准修订的价格表不是带 default 兜底条目/u);
});

test('参数写错要报错', () => {
  const saved = process.env.PRICE_BASE_REF;
  delete process.env.PRICE_BASE_REF;
  try {
    assert.deepEqual(parseArgs([]), { base: null, noBase: false, publish: false });
    assert.deepEqual(parseArgs(['--base', 'origin/prices', '--publish']), { base: 'origin/prices', noBase: false, publish: true });
    assert.throws(() => parseArgs(['--base']), /需要一个 git 引用/u);
    assert.throws(() => parseArgs(['--bsae', 'x']), /未知参数/u);
    // 发布必须显式给基准；第一次发布显式写 --no-base。
    assert.throws(() => parseArgs(['--publish']), /--publish 必须显式给基准/u);
    assert.deepEqual(parseArgs(['--publish', '--no-base']), { base: null, noBase: true, publish: true });
    assert.throws(() => parseArgs(['--base', 'origin/prices', '--no-base']), /不能同时给/u);
  } finally {
    if (saved !== undefined) process.env.PRICE_BASE_REF = saved;
  }
});
