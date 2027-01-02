// 价格表发布前的判据：自洽、修订号递增、相邻修订之间没有离谱的价格跳变。
//
// 为什么值得单独一条判据：`src-tauri/prices.json` 经 `publish-prices.yml` 推到 `prices` 分支后，
// 开着自动更新的用户 24 小时内就会用上。小数点错一位（3.0 写成 30.0）能通过格式校验，也不会让
// 任何测试变红，却会让所有人的预估费用差一个量级。
//
// 三件事：
//   1. `prices.meta.json` 的 `prices_sha256` 等于 `prices.json` 原始字节的 SHA-256（客户端按它校验）；
//   2. 与基准修订相比，价格表改了内容，`revision` 就必须变大；
//   3. 与基准修订相比，任一已有型号在任一时段（含高峰与空闲）、任一长上下文档位上**实际生效**的任一单价变动超过
//      MAX_PRICE_RATIO 倍即失败。新增型号不算；删掉的型号会落到 `default` 兜底价，按兜底价比。
//
// 「实际生效的单价」按客户端的规则算（`src-tauri/src/pricing/schedule.rs` 的选段、继承与分档，
// `rates.rs` 的缺省：缺缓存读价按输入价 × 0.1，缺缓存写价按输入价 × 1.25）。所以下面这些改动
// 都在比较范围里，不需要另外登记：删掉某项单价后回落到推导价、新增 / 删除 / 移动 `history` 旧价段、
// 改 `tiers` 的阈值或倍率。比较点取两版 `until` 分界点的并集（每个时段一个点）乘以两版分档阈值的
// 并集（每个档位一个点）。JS 这份规则与 Rust 的一致性由同一批样例保证：
// `src-tauri/src/pricing/tests/effective_rates_cases.json` 同时被本脚本的自测与 Rust 的
// `effective_rates_match_the_shared_cases` 读取，改规则必须两边同改。
//
// 基准修订：
//   - 默认（CI 与本机 `npm run check`）：PR 分支取与 `origin/main` 的合并基点，`main` 上取上一个提交；
//     也可以用 `--base <git 引用>` 或环境变量 PRICE_BASE_REF 指定。取不到基准时失败，不假通过。
//   - 发布工作流：`--base origin/prices --publish`（已发布的那一份）。`--publish` 必须显式给基准。
//   - 基准读不出来一律失败：引用解析不了、缺文件、版本信息不是合法 JSON、修订号无效、摘要与表不符。
//     只有 `prices` 分支确实还不存在的第一次发布才用 `--no-base`（只查自洽），由发布工作流在
//     确认远端没有这个分支、且触发时勾选了「首次发布」之后传入。
//
// 确实要放行一次大幅调价（官方真的调了）：在 `scripts/price-jump-exemptions.json` 的 `exemptions`
// 里登记 `model`、`field`、`from`、`to` 与 `reason`（写官方价格页的出处）。`field` 是四项单价之一，
// `from`/`to` 是这次变动前后实际生效的数值（报错里原样给出），要完全一致，所以一条豁免只放行这一次变动。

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
const isRate = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
/** 型号键首尾不允许出现的字符；Rust 那边是 `char::is_whitespace` 加 U+FEFF。 */
const EDGE_WHITESPACE = /^[\p{White_Space}\uFEFF]+|[\p{White_Space}\uFEFF]+$/gu;

const numberOr = (value, fallback) => (typeof value === 'number' ? value : fallback);

// ---- 客户端计价规则的 JS 版本（与 schedule.rs / rates.rs 逐条对应，见文件头的一致性说明）----

/**
 * `until` 只认严格的 RFC 3339（Rust 用 `DateTime::parse_from_rfc3339`），且秒的小数最多三位；认不出返回 null。
 * 限到毫秒：JS 的时间只到毫秒，Rust 到纳秒，更细的分界点在这里会被并成同一个点而漏比。
 */
export function untilMs(segment) {
  const until = segment?.until;
  if (typeof until !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(until)) return null;
  const ms = Date.parse(until);
  return Number.isNaN(ms) ? null : ms;
}

const historyOf = (entry) => (Array.isArray(entry?.history) ? entry.history : []);

/** `schedule.rs` 的 `segment_index`：0 是现价，`i + 1` 是 `history[i]`；时间未知（null）取现价。 */
export function segmentIndex(entry, atMs) {
  if (atMs === null) return 0;
  const index = historyOf(entry).findIndex((segment) => {
    const until = untilMs(segment);
    return until !== null && atMs < until;
  });
  return index + 1;
}

/** `schedule.rs` 的 `segment_field`：段里写了用段里的，否则用条目的。 */
function segmentField(entry, segment, field) {
  const own = segment > 0 ? historyOf(entry)[segment - 1] : undefined;
  return isObject(own) && Object.hasOwn(own, field) ? own[field] : entry?.[field];
}

/** `schedule.rs` 的 `off_peak_of`：这一段的空闲时段折扣，没有为 null。 */
const offPeakOf = (entry, segment) => segmentField(entry, segment, 'off_peak') ?? null;

/** `off_peak.rs` 的 `applies`：这一刻是否按空闲时段计。 */
export function isOffPeak(rule, atMs) {
  const since = untilMs({ until: rule?.since });
  if (atMs === null || since === null || atMs < since) return false;
  const at = new Date(atMs);
  const hour = at.getUTCHours();
  const weekday = at.getUTCDay();
  const date = at.toISOString().slice(0, 10);
  const peak = weekday >= 1 && weekday <= 5
    && rule.peak_hours_utc.some(([from, to]) => hour >= from && hour < to)
    && !rule.holidays.some(([first, last]) => date >= first && date <= last);
  return !peak;
}

/** `schedule.rs` 的 `tiers_of`。 */
function tiersOf(entry, segment) {
  const tiers = segmentField(entry, segment, 'tiers');
  return Array.isArray(tiers) ? tiers : [];
}

const tierThreshold = (tier) => (Number.isSafeInteger(tier?.above_prompt_tokens) ? tier.above_prompt_tokens : null);

/** `schedule.rs` 的 `tier_index`：0 是标准档，`i + 1` 是 `tiers[i]`；取超过的阈值里最高的一档。 */
export function tierIndex(entry, segment, promptTokens) {
  let best = 0;
  let bestThreshold = null;
  tiersOf(entry, segment).forEach((tier, index) => {
    const above = tierThreshold(tier);
    if (above === null || !(promptTokens > above)) return;
    if (bestThreshold === null || above >= bestThreshold) {
      best = index + 1;
      bestThreshold = above;
    }
  });
  return best;
}

/**
 * 第 `segment` 段、第 `tier` 档（`offPeak`：空闲时段）实际生效的四项单价：`schedule.rs` 的 `entry_at`（段里写了的字段
 * 覆盖现价，分档倍率与空闲折扣只乘写了的单价）接 `rates.rs` 的 `estimate_cost_with_price` 的缺省
 * （输入 1、输出 3、缓存读 = 输入 × 0.1、缓存写 = 输入 × 1.25，缺省项按乘过倍率的输入价推导）。
 */
export function effectiveRates(entry, segment = 0, tier = 0, offPeak = false) {
  const effective = {};
  if (isObject(entry)) {
    for (const field of RATE_FIELDS) if (Object.hasOwn(entry, field)) effective[field] = entry[field];
    const old = segment > 0 ? historyOf(entry)[segment - 1] : undefined;
    if (isObject(old)) {
      for (const field of RATE_FIELDS) if (Object.hasOwn(old, field)) effective[field] = old[field];
    }
    const multipliers = tier > 0 ? tiersOf(entry, segment)[tier - 1]?.multipliers : undefined;
    if (isObject(multipliers)) {
      for (const field of RATE_FIELDS) {
        if (typeof multipliers[field] === 'number' && typeof effective[field] === 'number') effective[field] *= multipliers[field];
      }
    }
    const discount = offPeak ? offPeakOf(entry, segment)?.multiplier : undefined;
    if (typeof discount === 'number') {
      for (const field of RATE_FIELDS) if (typeof effective[field] === 'number') effective[field] *= discount;
    }
  }
  const input = numberOr(effective.input, 1.0);
  return {
    input,
    output: numberOr(effective.output, 3.0),
    cache_input: numberOr(effective.cache_input, input * 0.1),
    cache_write: numberOr(effective.cache_write, input * 1.25),
  };
}

/** 一条记录（时间 `atMs`，提示长度 `promptTokens`，逐请求记账的工具）实际生效的四项单价。 */
export function ratesForRecord(entry, atMs, promptTokens) {
  const segment = segmentIndex(entry, atMs);
  return effectiveRates(entry, segment, tierIndex(entry, segment, promptTokens), isOffPeak(offPeakOf(entry, segment), atMs));
}

// ---- 比较 ----

/** 两个单价差了多少倍；一边是 0 另一边不是，算无穷大。 */
export function ratio(from, to) {
  if (from === to) return 1;
  if (from === 0 || to === 0) return Number.POSITIVE_INFINITY;
  return Math.max(from / to, to / from);
}

/** 两版条目的全部时段：每个时段给一个落在其中的时间点和说明文字。 */
function periods(oldEntry, newEntry) {
  const untils = new Map();
  for (const entry of [oldEntry, newEntry]) {
    const boundaries = historyOf(entry).map((segment) => segment?.until);
    for (let segment = 0; segment <= historyOf(entry).length; segment += 1) boundaries.push(offPeakOf(entry, segment)?.since);
    for (const until of boundaries) {
      const ms = untilMs({ until });
      if (ms !== null) untils.set(ms, until);
    }
  }
  const sorted = [...untils].sort((a, b) => a[0] - b[0]);
  if (sorted.length === 0) return [{ atMs: null, label: '' }];
  return [
    { atMs: sorted[0][0] - 1, label: `早于 ${sorted[0][1]} 的记录` },
    ...sorted.map(([ms, text]) => ({ atMs: ms, label: `${text} 起的记录` })),
  ];
}

/** 两版条目在各自生效段上的全部档位：每个档位给一个落在其中的提示长度。 */
function promptBands(oldEntry, oldSegment, newEntry, newSegment) {
  const thresholds = new Set();
  for (const tier of [...tiersOf(oldEntry, oldSegment), ...tiersOf(newEntry, newSegment)]) {
    const above = tierThreshold(tier);
    if (above !== null) thresholds.add(above);
  }
  return [
    { promptTokens: 0, label: '' },
    ...[...thresholds].sort((a, b) => a - b).map((above) => ({ promptTokens: above + 1, label: `提示长度超过 ${above}` })),
  ];
}

/**
 * 这个时段里两版各自可能是高峰还是空闲：[旧版空闲, 新版空闲, 说明]。两版的时段规则一样时只有
 * 同为高峰、同为空闲两种；规则改了，同一刻可能一版高峰一版空闲，四种都比。
 */
function peakStates(oldRule, newRule, atMs) {
  const started = (rule) => rule !== null && atMs !== null && atMs >= (untilMs({ until: rule.since }) ?? Number.POSITIVE_INFINITY);
  const hours = (rule) => JSON.stringify([rule.peak_hours_utc, rule.holidays]);
  const [oldOn, newOn] = [started(oldRule), started(newRule)];
  const same = oldOn && newOn && hours(oldRule) === hours(newRule);
  const states = [[false, false, '']];
  if (oldOn && !same) states.push([true, false, '原来的空闲时段']);
  if (newOn && !same) states.push([false, true, '现在的空闲时段']);
  if (oldOn && newOn) states.push([true, true, '空闲时段']);
  return states;
}

/**
 * 基准表里已有的型号在新表里的全部超限变动，按实际生效的单价比。同一型号、同一字段、同样的
 * 前后数值只报一次，`where` 记第一个出现的时段与档位。
 */
export function findJumps(before, after, limit = MAX_PRICE_RATIO) {
  const jumps = new Map();
  for (const [model, oldEntry] of Object.entries(before ?? {})) {
    const removed = !Object.hasOwn(after ?? {}, model);
    const newEntry = removed ? after?.default : after[model];
    for (const period of periods(oldEntry, newEntry)) {
      const oldSegment = segmentIndex(oldEntry, period.atMs);
      const newSegment = segmentIndex(newEntry, period.atMs);
      for (const band of promptBands(oldEntry, oldSegment, newEntry, newSegment)) {
        for (const [oldOff, newOff, state] of peakStates(offPeakOf(oldEntry, oldSegment), offPeakOf(newEntry, newSegment), period.atMs)) {
          const from = effectiveRates(oldEntry, oldSegment, tierIndex(oldEntry, oldSegment, band.promptTokens), oldOff);
          const to = effectiveRates(newEntry, newSegment, tierIndex(newEntry, newSegment, band.promptTokens), newOff);
          for (const field of RATE_FIELDS) {
            const times = ratio(from[field], to[field]);
            const key = `${model}\t${field}\t${from[field]}\t${to[field]}`;
            if (times > limit && !jumps.has(key)) {
              jumps.set(key, {
                model, field, from: from[field], to: to[field], ratio: times, removed,
                where: [period.label, state, band.label].filter(Boolean).join('，'),
              });
            }
          }
        }
      }
    }
  }
  return [...jumps.values()];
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
  if (registry.removedModels !== undefined && !Array.isArray(registry.removedModels)) problems.push(`${EXEMPTIONS_FILE} 的 removedModels 必须是数组`);
  for (const item of Array.isArray(registry.removedModels) ? registry.removedModels : []) {
    if (typeof item?.model !== 'string' || !item.model) problems.push('removedModels 里有一项缺少 model');
    if (typeof item?.reason !== 'string' || item.reason.trim().length < 10) problems.push(`removedModels 的 ${item?.model ?? '?'} 缺少说明（reason，写它的记录落到哪个条目）`);
  }
  return problems;
}

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * 全部检查。`current` / `base` 是 `{ pricesBytes: Buffer, meta: object }`；`base` 为空表示没有基准
 * （第一次发布，调用方显式确认过）。给了基准，基准自己就必须读得出来：修订号有效、价格表可解析、
 * 摘要与表相符，否则算问题。返回问题列表（空 = 通过）。
 */
export function checkPriceTable({ current, base, exemptions = [], removedModels = [], limit = MAX_PRICE_RATIO, requireNewerRevision = false }) {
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
  // 当前表自身的写法检查不依赖基准：首次发布（没有基准）时也要查。
  // 客户端匹配型号前会去掉首尾空白并转小写（rates.rs 的 evaluate_model_match），规整后相同的两个键
  // 里它会挑一个来用；判据按字面键逐个比，看不出实际生效的是哪个。所以规整后重复的键、带首尾空白的键都不收。
  const normalizedKeys = new Map();
  for (const model of Object.keys(prices)) {
    // 与 feed.rs 的 validate_table 用同一套规则：首尾空白 = Unicode White_Space 加 U+FEFF，大小写只折 ASCII。
    const trimmed = model.replace(EDGE_WHITESPACE, '');
    const normalized = trimmed.replace(/[A-Z]/gu, (letter) => letter.toLowerCase());
    if (model !== trimmed) problems.push(`型号键 ${JSON.stringify(model)} 带首尾空白：客户端会把它当成 ${JSON.stringify(trimmed)}，去掉空白再提交`);
    if (normalizedKeys.has(normalized)) {
      problems.push(`型号键 ${JSON.stringify(normalizedKeys.get(normalized))} 与 ${JSON.stringify(model)} 在客户端看来是同一个型号（忽略大小写与首尾空白）：只能留一个`);
    } else {
      normalizedKeys.set(normalized, model);
    }
  }
  for (const [model, entry] of Object.entries(prices)) {
    for (let segment = 0; segment <= historyOf(entry).length; segment += 1) {
      const rule = offPeakOf(entry, segment);
      if (rule !== null && (untilMs({ until: rule.since }) === null || !Array.isArray(rule.peak_hours_utc) || !Array.isArray(rule.holidays))) {
        problems.push(`${model} 的 off_peak 缺少 since（RFC 3339，秒的小数最多三位）、peak_hours_utc 或 holidays`);
      }
    }
    for (const segment of historyOf(entry)) {
      if (untilMs(segment) === null) problems.push(`${model} 的 history 里有一段的 until 不是 RFC 3339 时间，或秒的小数超过三位（${JSON.stringify(segment?.until)}）：发布检查只比到毫秒`);
    }
  }
  if (!base) return problems;

  const changed = !current.pricesBytes.equals(base.pricesBytes);
  const baseRevision = base.meta?.revision;
  if (!Number.isInteger(baseRevision) || baseRevision < 1) {
    problems.push(`基准修订的 revision 无效（${JSON.stringify(baseRevision) ?? '缺失'}）：无法确认新修订号比它大，不能当作通过`);
  } else if (base.meta?.prices_sha256 !== sha256Hex(base.pricesBytes)) {
    problems.push('基准修订的 prices_sha256 与它的价格表不符：基准本身已损坏，先查清再发布');
  }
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
  if (!isObject(basePrices) || !basePrices.default) {
    problems.push('基准修订的价格表不是带 default 兜底条目的 JSON 对象，无法比较价格变动');
    return problems;
  }
  // 被删的型号实际落到哪个价，取决于客户端的型号匹配与各工具自己的兜底键（不一定是 default），
  // 这里不复制那套规则：删型号一律要逐个登记，登记时自己核对过落点。
  const registeredRemovals = new Set(removedModels.map((item) => item?.model));
  for (const model of Object.keys(basePrices)) {
    if (Object.hasOwn(prices, model) || registeredRemovals.has(model)) continue;
    problems.push(
      `${model} 被从价格表里删掉了：它的记录会改按别的条目计价（别的型号键、所属工具的兜底键或 default），判据不推断落点。\n`
      + `    删错了就加回去；确实要删时，核对它的记录会落到哪个条目、价差多少，再在 ${EXEMPTIONS_FILE} 的 removedModels 登记 `
      + `{"model": "${model}", "reason": "…落到哪个条目、为什么可以…"}`,
    );
  }
  for (const jump of findJumps(basePrices, prices, limit)) {
    if (isExempt(jump, exemptions)) continue;
    if (jump.removed && registeredRemovals.has(jump.model)) continue;
    const times = Number.isFinite(jump.ratio) ? `${jump.ratio.toFixed(2)} 倍` : '从 0 变为非 0 或相反';
    problems.push(
      `${jump.model} 的 ${jump.field}${jump.where ? `（${jump.where}）` : ''} 实际生效的单价从 ${jump.from} 变成 ${jump.to}`
      + `${jump.removed ? '（型号被删，落到 default 兜底价）' : ''}，变动 ${times}，超过上限 ${limit} 倍。\n`
      + '    删掉某项单价会回落到按输入价推导的价，增删或移动 history 段会改变那段时间的记录用的价，这些都算。\n'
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

/**
 * 读某个 git 引用里的两份文件。读不出来一律抛错，不把「读坏了」当成「没有基准」：
 * 引用解析不了、缺任一文件、版本信息不是合法 JSON 都是失败。确实没有基准的第一次发布
 * 由调用方用 `--no-base` 显式声明，不走这个函数。
 */
export function readBase(ref, root = repoRoot) {
  if (tryGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], root) === null) {
    throw new Error(`基准修订 ${ref} 解析不了（浅克隆？）；用 --base 或 PRICE_BASE_REF 指定，CI 需要完整历史`);
  }
  const show = (file) => {
    try {
      return git(['show', `${ref}:${file}`], root);
    } catch {
      throw new Error(`基准修订 ${ref} 里读不到 ${file}：基准必须同时有价格表和版本信息。`
        + '只有 prices 分支还不存在的第一次发布才能用 --no-base 跳过比较');
    }
  };
  const pricesBytes = show(PRICES_FILE);
  const metaBytes = show(META_FILE);
  let meta;
  try {
    meta = JSON.parse(metaBytes.toString('utf8'));
  } catch (error) {
    throw new Error(`基准修订 ${ref} 的 ${META_FILE} 不是合法 JSON：${error.message}`);
  }
  return { pricesBytes, meta };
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
  if (options.noBase && argv.includes('--base')) throw new Error('--base 与 --no-base 不能同时给');
  if (options.publish && !options.noBase && !options.base) {
    throw new Error('--publish 必须显式给基准：--base <已发布的引用>；prices 分支还不存在的第一次发布用 --no-base');
  }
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
    let baseLabel = '无（--no-base：第一次发布，只查自洽）';
    if (!options.noBase) {
      const ref = options.base ?? defaultBaseRef();
      if (!ref) throw new Error('找不到基准修订（没有 origin/main，也没有上一个提交）；用 --base 或 PRICE_BASE_REF 指定');
      base = readBase(ref);
      baseLabel = ref;
    }
    problems.push(...checkPriceTable({
      current, base, exemptions: registry.exemptions ?? [], removedModels: registry.removedModels ?? [], requireNewerRevision: options.publish,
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
