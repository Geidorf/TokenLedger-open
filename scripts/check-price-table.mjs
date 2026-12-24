// 价格表发布前的判据：自洽、修订号递增、相邻修订之间没有离谱的价格跳变。
//
// 为什么值得单独一条判据：`src-tauri/prices.json` 经 `publish-prices.yml` 推到 `prices` 分支后，
// 开着自动更新的用户 24 小时内就会用上。小数点错一位（3.0 写成 30.0）能通过格式校验，也不会让
// 任何测试变红，却会让所有人的预估费用差一个量级。
//
// 三件事：
//   1. `prices.meta.json` 的 `prices_sha256` 等于 `prices.json` 原始字节的 SHA-256（客户端按它校验）；
//   2. 与基准修订相比，价格表改了内容，`revision` 就必须变大；
//   3. 与基准修订相比，任一已有型号的任一单价变动超过 MAX_PRICE_RATIO 倍即失败。新增型号不算；
//      删掉的型号会落到 `default` 兜底价，按兜底价比。
//
// 基准修订：
//   - 默认（CI 与本机 `npm run check`）：PR 分支取与 `origin/main` 的合并基点，`main` 上取上一个提交；
//     也可以用 `--base <git 引用>` 或环境变量 PRICE_BASE_REF 指定。取不到基准时失败，不假通过。
//   - 发布工作流：`--base origin/prices`（已发布的那一份）；第一次发布用 `--no-base`，只查自洽。
//
// 确实要放行一次大幅调价（官方真的调了）：在 `scripts/price-jump-exemptions.json` 的 `exemptions`
// 里登记 `model`、`field`、`from`、`to` 与 `reason`（写官方价格页的出处）。`from`/`to` 要与这次
// 变动的数值完全一致，所以一条豁免只放行这一次变动。

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const PRICES_FILE = 'src-tauri/prices.json';
export const META_FILE = 'src-tauri/prices.meta.json';
export const EXEMPTIONS_FILE = 'scripts/price-jump-exemptions.json';
/** 相邻修订之间单价变动的上限倍数（涨跌都算）。 */
export const MAX_PRICE_RATIO = 5;
/** 与 `src-tauri/src/pricing/schedule.rs` 的 PRICE_RATE_FIELDS 一致。 */
export const RATE_FIELDS = ['input', 'output', 'cache_input', 'cache_write'];
/** 型号被删后落到兜底条目，兜底条目只保证有这两项。 */
const FALLBACK_FIELDS = ['input', 'output'];

const isRate = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** 一个条目里参与比较的全部单价：现价四项，加上每段旧价（按 `until` 认段）。 */
export function ratesOf(entry) {
  const rates = new Map();
  if (!entry || typeof entry !== 'object') return rates;
  for (const field of RATE_FIELDS) if (isRate(entry[field])) rates.set(field, entry[field]);
  for (const segment of Array.isArray(entry.history) ? entry.history : []) {
    if (!segment || typeof segment.until !== 'string') continue;
    for (const field of RATE_FIELDS) {
      if (isRate(segment[field])) rates.set(`history[until=${segment.until}].${field}`, segment[field]);
    }
  }
  return rates;
}

/** 两个单价差了多少倍；一边是 0 另一边不是，算无穷大。 */
export function ratio(from, to) {
  if (from === to) return 1;
  if (from === 0 || to === 0) return Number.POSITIVE_INFINITY;
  return Math.max(from / to, to / from);
}

/** 基准表里已有的型号在新表里的全部超限变动。 */
export function findJumps(before, after, limit = MAX_PRICE_RATIO) {
  const jumps = [];
  for (const [model, oldEntry] of Object.entries(before ?? {})) {
    const removed = !Object.hasOwn(after ?? {}, model);
    const newRates = removed ? ratesOf(after?.default) : ratesOf(after[model]);
    for (const [field, from] of ratesOf(oldEntry)) {
      if (removed && !FALLBACK_FIELDS.includes(field)) continue;
      const to = newRates.get(field);
      // 新表里没有这一项（删了某项单价或某段旧价）：没有可比的数，不在这条判据里。
      if (to === undefined) continue;
      const times = ratio(from, to);
      if (times > limit) jumps.push({ model, field, from, to, ratio: times, removed });
    }
  }
  return jumps;
}

export function isExempt(jump, exemptions) {
  return exemptions.some((item) => item.model === jump.model && item.field === jump.field
    && item.from === jump.from && item.to === jump.to);
}

/** 豁免清单本身写得对不对。 */
export function exemptionProblems(registry) {
  const problems = [];
  if (!Array.isArray(registry?.exemptions)) return [`${EXEMPTIONS_FILE} 缺少 exemptions 数组`];
  for (const item of registry.exemptions) {
    const where = `${item?.model ?? '?'} ${item?.field ?? '?'}`;
    if (typeof item?.model !== 'string' || typeof item?.field !== 'string') problems.push(`豁免项缺少 model 或 field：${where}`);
    if (!isRate(item?.from) || !isRate(item?.to)) problems.push(`豁免项的 from / to 必须是这次变动前后的数值：${where}`);
    if (typeof item?.reason !== 'string' || item.reason.trim().length < 10) problems.push(`豁免项缺少说明（reason，写官方价格页出处）：${where}`);
  }
  return problems;
}

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * 全部检查。`current` / `base` 是 `{ pricesBytes: Buffer, meta: object }`；`base` 为空表示没有基准
 * （第一次发布）。返回问题列表（空 = 通过）。
 */
export function checkPriceTable({ current, base, exemptions = [], limit = MAX_PRICE_RATIO, requireNewerRevision = false }) {
  const problems = [];
  let prices;
  try {
    prices = JSON.parse(current.pricesBytes.toString('utf8'));
  } catch (error) {
    return [`${PRICES_FILE} 不是合法 JSON：${error.message}`];
  }
  if (!prices || typeof prices !== 'object' || Array.isArray(prices) || !prices.default) {
    return [`${PRICES_FILE} 必须是带 default 兜底条目的 JSON 对象`];
  }
  const { meta } = current;
  if (!Number.isInteger(meta?.revision) || meta.revision < 1) problems.push(`${META_FILE} 的 revision 必须是正整数`);
  const digest = sha256Hex(current.pricesBytes);
  if (meta?.prices_sha256 !== digest) {
    problems.push(`${META_FILE} 的 prices_sha256 与 ${PRICES_FILE} 不符（应为 ${digest}）；改了价格表要同时更新摘要并把 revision 加 1`);
  }
  if (!base) return problems;

  const changed = !current.pricesBytes.equals(base.pricesBytes);
  const baseRevision = base.meta?.revision;
  if (Number.isInteger(baseRevision) && Number.isInteger(meta?.revision)) {
    if (meta.revision < baseRevision) problems.push(`revision 不能变小：基准是 ${baseRevision}，现在是 ${meta.revision}`);
    else if ((changed || requireNewerRevision) && meta.revision === baseRevision) {
      problems.push(changed
        ? `价格表内容变了但 revision 还是 ${baseRevision}：客户端只在修订号变大时采用新表，请把 revision 加 1`
        : `要发布的修订号 ${meta.revision} 不比已发布的新`);
    }
  }
  let basePrices;
  try {
    basePrices = JSON.parse(base.pricesBytes.toString('utf8'));
  } catch {
    problems.push('基准修订的价格表无法解析，无法比较价格变动');
    return problems;
  }
  for (const jump of findJumps(basePrices, prices, limit)) {
    if (isExempt(jump, exemptions)) continue;
    const times = Number.isFinite(jump.ratio) ? `${jump.ratio.toFixed(2)} 倍` : '从 0 变为非 0 或相反';
    problems.push(
      `${jump.model} 的 ${jump.field} 从 ${jump.from} 变成 ${jump.to}${jump.removed ? '（型号被删，落到 default 兜底价）' : ''}，`
      + `变动 ${times}，超过上限 ${limit} 倍。\n`
      + `    写错了就改回去；官方确实这样调价时，在 ${EXEMPTIONS_FILE} 登记 `
      + `{"model": "${jump.model}", "field": "${jump.field}", "from": ${jump.from}, "to": ${jump.to}, "reason": "…出处…"}`,
    );
  }
  return problems;
}

function git(args, root) {
  return execFileSync('git', args, { cwd: root, encoding: 'buffer', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 });
}

function tryGit(args, root) {
  try {
    return git(args, root).toString('utf8').trim();
  } catch {
    return null;
  }
}

/** 默认基准：PR 分支取与 origin/main 的合并基点；已经在 main 的提交上就取上一个提交。 */
export function defaultBaseRef(root = repoRoot) {
  const head = tryGit(['rev-parse', 'HEAD'], root);
  if (!head) return null;
  const mergeBase = tryGit(['merge-base', 'HEAD', 'origin/main'], root);
  if (mergeBase && mergeBase !== head) return mergeBase;
  return tryGit(['rev-parse', '--verify', '--quiet', 'HEAD~1^{commit}'], root);
}

/** 读某个 git 引用里的两份文件；那个修订里还没有价格表版本信息时返回 null。 */
export function readBase(ref, root = repoRoot) {
  if (tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root) === null) {
    throw new Error(`基准修订 ${ref} 解析不了（浅克隆？）；用 --base 或 PRICE_BASE_REF 指定，CI 需要完整历史`);
  }
  try {
    return {
      pricesBytes: git(['show', `${ref}:${PRICES_FILE}`], root),
      meta: JSON.parse(git(['show', `${ref}:${META_FILE}`], root).toString('utf8')),
    };
  } catch {
    return null;
  }
}

export function parseArgs(argv) {
  const options = { base: process.env.PRICE_BASE_REF?.trim() || null, noBase: false, publish: false };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--base') options.base = argv[index += 1] ?? '';
    else if (argv[index] === '--no-base') options.noBase = true;
    else if (argv[index] === '--publish') options.publish = true;
    else throw new Error(`未知参数：${argv[index]}`);
  }
  if (options.base === '') throw new Error('--base 需要一个 git 引用');
  return options;
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const current = {
      pricesBytes: fs.readFileSync(path.join(repoRoot, PRICES_FILE)),
      meta: JSON.parse(fs.readFileSync(path.join(repoRoot, META_FILE), 'utf8')),
    };
    const registry = JSON.parse(fs.readFileSync(path.join(repoRoot, EXEMPTIONS_FILE), 'utf8'));
    const problems = exemptionProblems(registry);
    let base = null;
    let baseLabel = '无（第一次发布，只查自洽）';
    if (!options.noBase) {
      const ref = options.base ?? defaultBaseRef();
      if (!ref) throw new Error('找不到基准修订（没有 origin/main，也没有上一个提交）；用 --base 或 PRICE_BASE_REF 指定');
      base = readBase(ref);
      baseLabel = base ? ref : `${ref}（该修订还没有价格表版本信息，只查自洽）`;
    }
    problems.push(...checkPriceTable({
      current, base, exemptions: registry.exemptions ?? [], requireNewerRevision: options.publish,
    }));
    if (problems.length > 0) {
      console.error(`价格表判据未通过（${problems.length} 项，基准：${baseLabel}）：\n`);
      for (const problem of problems) console.error(`  - ${problem}`);
      process.exitCode = 1;
    } else {
      console.log(`价格表判据通过：修订 ${current.meta.revision}，基准：${baseLabel}，单价变动上限 ${MAX_PRICE_RATIO} 倍。`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
