import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mentionsByLine } from './sensitive-mentions.mjs';

// 公开仓库红线：提交消息、PR 标题与正文、代码、注释、文档里不得出现竞品信息。
// 名单只以 SHA-256 摘要入库，脚本与 CI 日志都不会写出明文；命中时只报位置。
// 增删词条：把小写词条的 sha256 十六进制摘要加进来，长度写在 length 里。
export const TERM_DIGESTS = [
  { length: 6, sha256: '8a88fbb234ec0452991a71276cb1be9e6aca02cafbe4718831d165373b968a9b' },
  { length: 6, sha256: 'ea48b1b43f89e01d9236c8243f91285eeeaa249eba5902e64ed7ff1048e70e85' },
  { length: 8, sha256: 'f39ebf80473271f8697742c53d5549d9d240f54982521a0b1f4616cb894cea17' },
];

/** 存量棘轮的基线。旧版按文件记录含名单词的路径，删掉那些行不能拿去抵扣别处的新增。 */
const RATCHET_BASELINE = 'docs/architecture/sensitive-terms-baseline.json';

/**
 * 已经发布、改名就会读不了旧数据的名称（同样只存摘要）。代码里可以随处使用，
 * 文档与夹具只有 CONTRACT_LOCATIONS 可以写；注释里仍不行。
 */
export const CONTRACT_NAMES = [
  { sha256: 'a667d34ed46c60c85f269fd2e8c643b498b38aac94b074c7afb15d4a61d788b4', reason: '已落盘的设置字段' },
  { sha256: 'b4f0a61ec80958e9fecf8ea71ea5716ec38295a092bfc19cc9904df98087e449', reason: '已落盘的设置字段' },
  { sha256: 'd7889b8edd5a351a6011d8528bc26a6abfd75762d8abc6d6700cec8f0309ac18', reason: '已入库的额度原因码' },
  { sha256: 'a53a8397dc2db540f95febe6d6067464ec24ed634c06d4b73e08533af3b0a660', reason: '已入库的额度原因码' },
  { sha256: '6d23813a60cb6522ede341a8e7ef2b3b7f3a8cf4e09a483fd88be850d8d8c1dd', reason: '已入库的额度原因码' },
  { sha256: 'f3d8984725cf8d7693266cb3aef88740853244fc10d8f5a349e248ac2438ca15', reason: '已入库的额度原因码' },
  { sha256: '925fc555bbda1c1bdf15fa3efb56ab54dfba21553a6fbafa18104443179fcd2a', reason: '已入库的额度原因码' },
  { sha256: '12fe43fab7ac15c044e6ab9b7d7d7c20ea9b371ab48aa96f0ab1f46bf5136032', reason: '已入库的额度原因码' },
  { sha256: 'c781f45abccff7d9fa6bbe8905b67ec9688f6aec0ceabaa751003db0794b5dfc', reason: '用户已在使用的环境变量' },
  { sha256: '9458e3d6fe50a2a1d713d49f562de915e66cff6bd3e55629ff0b7b7c632e570a', reason: '旧版导入记录的文件名' },
  { sha256: '5473dd5c2875a8ff508218cc169fe56e4f7655b1cd2d77e8691a3bf8ec3a36bb', reason: '旧版导入元信息的文件名' },
];

/** 必须逐字登记上述名称的非代码文件。 */
export const CONTRACT_LOCATIONS = [
  { path: 'docs/architecture/state-files.md', reason: '架构门禁要求登记每个落盘文件名' },
  { path: 'docs/architecture/environment.md', reason: '架构门禁要求登记每个环境变量' },
  { path: 'docs/contracts/', reason: '契约要写出线上的原因码与字段名' },
  { path: 'fixtures/', reason: '跨端夹具要与线上取值一致' },
];

const DIGEST_SET = new Set(TERM_DIGESTS.map((term) => term.sha256));
const LENGTHS = [...new Set(TERM_DIGESTS.map((term) => term.length))];

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** 同一个字母数字段在仓库里反复出现，记住结论后全树扫描快一个数量级。 */
const knownRuns = new Map();

function runHits(run, digests, lengths) {
  const cached = digests === DIGEST_SET ? knownRuns.get(run) : undefined;
  if (cached !== undefined) return cached;
  const hit = lengths.some((length) => {
    for (let start = 0; start + length <= run.length; start += 1) {
      if (digests.has(sha256(run.slice(start, start + length)))) return true;
    }
    return false;
  });
  if (digests === DIGEST_SET) knownRuns.set(run, hit);
  return hit;
}

/**
 * 是否含名单词条。按 [a-z0-9] 连续段切分后逐个子串比对摘要，所以驼峰、
 * 下划线、连字符拼接以及紧贴中文的写法都能命中。
 */
export function containsSensitiveTerm(text, digests = DIGEST_SET, lengths = LENGTHS) {
  const runs = String(text || '').toLowerCase().match(/[a-z0-9]+/gu) || [];
  return runs.some((run) => runHits(run, digests, lengths));
}

/** 报位置用：把路径里含名单词的字母数字段换成 `***`，免得文件名把词带进公开日志。 */
export function redact(text, digests = DIGEST_SET, lengths = LENGTHS) {
  return String(text).replace(/[A-Za-z0-9]+/gu, (run) =>
    containsSensitiveTerm(run, digests, lengths) ? '***' : run,
  );
}

/** 逐行检查，返回命中的行号（从 1 开始）。 */
export function findSensitiveLines(text) {
  return String(text || '')
    .split(/\r?\n/u)
    .flatMap((line, index) => (containsSensitiveTerm(line) ? [index + 1] : []));
}

/** 搬文件时常只改缩进。比较已有行时忽略空白差异，避免把原样搬移判成新增。 */
export function normalizeSensitiveLine(text) {
  return String(text || '').replace(/\s+/gu, ' ').trim();
}

function git(args) {
  const command = process.platform === 'win32' ? 'git.exe' : 'git';
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    encoding: 'utf8',
    maxBuffer: 512 * 1024 * 1024,
    shell: false,
  });
  if (result.error || result.status !== 0) {
    throw new Error(result.error?.message || result.stderr.trim() || `git ${args[0]} 失败`);
  }
  return result.stdout;
}

/** 提交消息全文（主题与正文）。 */
function checkCommitMessages(range) {
  return git(['log', '--format=%H%x1f%B%x1e', range])
    .split('\u001e')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => entry.split('\u001f'))
    .filter(([, body]) => containsSensitiveTerm(body))
    .map(([sha]) => `提交消息 ${sha.slice(0, 12)}`);
}

/** `A..B` 改成 `A...B`：只看 B 相对两者合并基点的改动，分支落后于 main 时不会把 main 的新内容算进来。 */
export function diffRange(range) {
  return range.includes('...') ? range : range.replace('..', '...');
}

/** diff 文件头里的路径；`/dev/null`（新增或删除）返回 null。含空格的路径末尾会多一个制表符。 */
export function patchPath(raw, prefix = 'b/') {
  if (raw === '/dev/null') return null;
  const unquoted = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw.replace(/\t$/u, '');
  return unquoted.startsWith(prefix) ? unquoted.slice(prefix.length) : unquoted;
}

/** 一行里真正命中名单的字母数字段。 */
export function sensitiveRuns(text, digests = DIGEST_SET, lengths = LENGTHS) {
  const runs = String(text || '').toLowerCase().match(/[a-z0-9]+/gu) || [];
  return runs.filter((run) => runHits(run, digests, lengths));
}

const CONTRACT_DIGESTS = new Set(CONTRACT_NAMES.map((name) => name.sha256));
const isContractName = (value) => CONTRACT_DIGESTS.has(sha256(value));
const isContractLocation = (file) => CONTRACT_LOCATIONS.some((item) => (item.path.endsWith('/') ? file.startsWith(item.path) : file === item.path));

/** 范围内含名单词的新增行与删除行，各自带文件与行号。 */
function changedSensitiveLines(diff) {
  const added = [];
  const removed = [];
  let from = null;
  let to = null;
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  for (const text of git(['-c', 'core.quotePath=false', 'diff', '-M', '--unified=0', '--no-color', '--no-ext-diff', diff]).split('\n')) {
    if (text.startsWith('diff --git ')) {
      inHunk = false;
      from = null;
      to = null;
    } else if (!inHunk && text.startsWith('--- ')) {
      from = patchPath(text.slice(4), 'a/');
    } else if (!inHunk && text.startsWith('+++ ')) {
      to = patchPath(text.slice(4));
    } else if (text.startsWith('@@')) {
      inHunk = true;
      const match = /-(\d+)(?:,\d+)? \+(\d+)/u.exec(text);
      oldLine = Number(match?.[1] ?? 0);
      newLine = Number(match?.[2] ?? 0);
    } else if (inHunk && text.startsWith('+')) {
      if (to && containsSensitiveTerm(text)) added.push({ file: to, from, line: newLine, text: text.slice(1) });
      newLine += 1;
    } else if (inHunk && text.startsWith('-')) {
      if (from && from !== RATCHET_BASELINE && containsSensitiveTerm(text)) removed.push({ file: from, line: oldLine, text: text.slice(1) });
      oldLine += 1;
    }
  }
  return { added, removed };
}

/** 取走一份；没有就返回 false。 */
function take(bag, key) {
  const left = bag.get(key) || 0;
  if (left > 0) bag.set(key, left - 1);
  return left > 0;
}

/**
 * 范围内新增的提及与新增或改名后的文件路径。一行新增内容只有以下情况放行：
 *   1. 原样搬移：与本范围删掉的一行（忽略空白）一一对应，每条删除行只抵扣一次；
 *   2. 行里每处提及都是登记过的契约名称，且写在代码里或 CONTRACT_LOCATIONS 里；
 *   3. 正常重构：提及都是代码标识或整段字面量，而且同一个文件原来就有它们，
 *      或者能与本范围删掉的一行代码一一对应（拆文件时顺手改了可见性、参数）。
 * 注释、文档、界面正文只认第 1、2 条：改动这样的行就得换成中性说法。
 */
function checkAddedContent(range) {
  const diff = diffRange(range);
  const [left, right] = diff.split('...');
  const head = right || 'HEAD';
  const base = git(['merge-base', left || 'HEAD', head]).trim();
  const violations = [];
  const renamed = git(['diff', '-M', '--name-status', '-z', '--diff-filter=AR', diff]).split('\0');
  for (let index = 0; index < renamed.length - 1; index += 2) {
    const source = renamed[index].startsWith('R') ? renamed[index += 1] : null;
    const file = renamed[index + 1];
    // 只换目录、不改名的文件没有引入新名称。
    if (source && !containsSensitiveTerm(path.posix.dirname(file)) && path.posix.basename(source) === path.posix.basename(file)) continue;
    if (containsSensitiveTerm(file)) violations.push(`文件路径 ${redact(file)}`);
  }

  const { added, removed } = changedSensitiveLines(diff);
  const parsed = new Map();
  const mentions = (revision, file) => {
    const key = `${revision}:${file}`;
    if (!parsed.has(key)) parsed.set(key, mentionsByLine(git(['show', key]), file, containsSensitiveTerm));
    return parsed.get(key);
  };
  const mentionKey = ({ kind, value }) => `${kind}\0${value}`;
  const refactorKey = (items) => (items.length > 0 && items.every(({ kind }) => kind !== 'prose') ? items.map(mentionKey).sort().join('\0\0') : null);

  const removedByText = new Map();
  for (const item of removed) {
    const key = normalizeSensitiveLine(item.text);
    removedByText.set(key, [...(removedByText.get(key) ?? []), item]);
  }
  const rewritten = added.filter((item) => !removedByText.get(normalizeSensitiveLine(item.text))?.pop());
  const removedCode = new Map();
  for (const { file, line } of [...removedByText.values()].flat()) {
    const key = refactorKey(mentions(base, file).get(line) ?? []);
    if (key) removedCode.set(key, (removedCode.get(key) || 0) + 1);
  }

  for (const { file, from, line } of rewritten) {
    const items = mentions(head, file).get(line) ?? [];
    const pending = items.filter(({ kind, value }) => !(isContractName(value) && (kind !== 'prose' || isContractLocation(file))));
    if (items.length > 0 && pending.length === 0) continue;
    const key = refactorKey(pending);
    if (key) {
      const known = new Set(from ? [...mentions(base, from).values()].flat().map(mentionKey) : []);
      // 本文件原有的标识也要消耗对应的删除行，免得同一条删除行再去放行别的文件。
      const replaced = take(removedCode, key);
      if (replaced || pending.every((item) => known.has(mentionKey(item)))) continue;
    }
    violations.push(`${redact(file)}:${line}`);
  }
  return [...violations, ...checkBaselineSlack(base, head)];
}

/**
 * 逐文件统计：路径命中算 1 条，内容命中按行计数。
 *
 * @returns {Map<string, number>} 相对路径 → 命中数
 */
export function countTree() {
  const counts = new Map();
  const bump = (file, by) => counts.set(file, (counts.get(file) || 0) + by);
  for (const file of git(['ls-files', '-z']).split('\0').filter(Boolean)) {
    if (containsSensitiveTerm(file)) bump(file, 1);
    let content;
    try {
      content = fs.readFileSync(file);
    } catch {
      continue;
    }
    if (content.includes(0)) continue;
    const text = content.toString('utf8');
    const hits = containsSensitiveTerm(text) ? findSensitiveLines(text) : [];
    if (hits.length > 0) bump(file, hits.length);
  }
  return counts;
}

/**
 * 范围内减少的存量必须同时从基线里扣掉，否则留下的余量会让下一个 PR 悄悄加回来。
 * 只比较「上限与实际的差额」有没有变大，已有的差额不会算到后来的人头上。
 */
function checkBaselineSlack(base, head) {
  // 推送到 main 时改动已经合并：两个 PR 各扣同一个数，合起来会少扣，这不是后一个 PR 的错。
  if (process.env.GITHUB_EVENT_NAME === 'push') return [];
  const total = (revision) => {
    if (git(['ls-tree', revision, '--', RATCHET_BASELINE]).trim() === '') return null;
    const value = JSON.parse(git(['show', `${revision}:${RATCHET_BASELINE}`])).total;
    return Number.isInteger(value) ? value : null;
  };
  const before = total(base);
  const after = total(head);
  // 旧版基线按文件记录，没有总数可比。
  if (before === null || after === null) return [];
  const count = (revision, file) => {
    if (git(['ls-tree', revision, '--', file]).trim() === '') return 0;
    const text = git(['show', `${revision}:${file}`]);
    const lines = text.includes('\0') || !containsSensitiveTerm(text) ? 0 : findSensitiveLines(text).length;
    return lines + (containsSensitiveTerm(file) ? 1 : 0);
  };
  const files = git(['diff', '--no-renames', '--name-only', '-z', base, head]).split('\0').filter(Boolean);
  const delta = files.reduce((sum, file) => sum + count(head, file) - count(base, file), 0);
  const slack = after - before - delta;
  if (slack <= 0) return [];
  return [`${RATCHET_BASELINE}：本范围净减少 ${-delta} 处，total 只调了 ${after - before}；请改成 ${after - slack}，不要留下可以加回来的余量`];
}

/** 全部受版本控制的文件路径与内容（二进制文件跳过）。 */
function checkTree() {
  const violations = [];
  for (const [file, count] of countTree()) {
    for (let index = 0; index < count; index += 1) violations.push(redact(file));
  }
  return violations;
}

/**
 * 校验基线文件本身是否合法：基线坏了而棘轮照样通过，比不装还危险（ADR-ARCH-513）。
 */
export function validateBaseline(baseline) {
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)) return ['基线必须是一个对象'];
  const extra = Object.keys(baseline).filter((key) => key !== 'total');
  if (extra.length > 0) return [`基线只允许 total 一个字段，多出了 ${extra.length} 个`];
  if (!Number.isInteger(baseline.total) || baseline.total < 0) return ['基线的 total 必须是非负整数'];
  return [];
}

/** 命中最多的几个文件，给失败信息用；路径里的名单词要打码。 */
const TOP_FILES = 10;

/**
 * 棘轮：存量不追究，只核全仓库的总数。变多了先看 `--range`：它不放行的行必须改掉；它放行的
 * （沿用的标识、登记过的契约名称）可以改高基线，但要在提交消息里写明原因。
 *
 * 清理存量要改名并迁移已落库的标识符，需要先拍板。
 * 变少在这里只提醒：两个 PR 各自减少存量，合到一起后总数会低于任何一份基线，那时让 main 变红
 * 没有意义。每个 PR 自己减少的部分由 `--range` 要求同步扣掉（见 `checkBaselineSlack`）。
 * 只记总数、不按文件记：搬文件、拆文件时总数不变，不该让人去同步基线。
 * 「删一处、别处加一处」总数看不出来，由 CI 对每个 PR 跑的 `--range` 拦。
 *
 * @param {Map<string, number>} counts `countTree()` 的返回值
 * @returns {{ violations: string[], warning?: string }}
 */
export function ratchetResult(counts, baseline) {
  const problems = validateBaseline(baseline);
  if (problems.length > 0) return { violations: problems };
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  if (total === baseline.total) return { violations: [] };
  if (total < baseline.total) {
    return { violations: [], warning: `存量从 ${baseline.total} 降到 ${total}，请顺手把 ${RATCHET_BASELINE} 的 total 改成 ${total}` };
  }
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, TOP_FILES);
  return {
    violations: [
      `总数从 ${baseline.total} 升到 ${total}，多了 ${total - baseline.total} 处；` +
      '提交后跑 node scripts/check-sensitive-terms.mjs --range origin/main..HEAD：' +
      '列出来的行要换成中性说法；没有列出任何行，说明多出来的是沿用的标识或登记过的契约名称，' +
      `能不多写就不多写，确实需要就把 ${RATCHET_BASELINE} 的 total 改成 ${total}，并在提交消息里写明原因`,
      `命中最多的文件：${top.map(([file, count]) => `${redact(file)}（${count}）`).join('、')}`,
    ],
  };
}

function checkTreeRatchet(baselinePath) {
  const baseline = JSON.parse(fs.readFileSync(path.resolve(baselinePath), 'utf8'));
  const { violations, warning } = ratchetResult(countTree(), baseline);
  if (warning) console.warn(process.env.GITHUB_ACTIONS === 'true' ? `::warning::${warning}` : `提醒：${warning}`);
  else if (violations.length === 0) console.log(`公开仓库红线棘轮通过：存量 ${baseline.total} 处，与基线一致。`);
  return violations;
}

function checkPullRequestEvent(eventPath) {
  const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
  const pr = event.pull_request || {};
  const violations = [];
  if (containsSensitiveTerm(pr.title)) violations.push('PR 标题');
  for (const line of findSensitiveLines(pr.body)) violations.push(`PR 正文第 ${line} 行`);
  return violations;
}

function usage() {
  return [
    '用法：',
    '  node scripts/check-sensitive-terms.mjs --file <提交消息文件>',
    '  node scripts/check-sensitive-terms.mjs --range <起点..终点>   # 提交消息与新增内容',
    '  node scripts/check-sensitive-terms.mjs --pr-event <事件 JSON> # PR 标题与正文',
    '  node scripts/check-sensitive-terms.mjs --tree                 # 全部受控文件',
    '  node scripts/check-sensitive-terms.mjs --tree-ratchet <基线>  # 存量总数不许变多，变少只提醒',
  ].join('\n');
}

export function run(args) {
  const [mode, value] = args;
  if (mode === '--tree') return checkTree();
  if (mode === '--tree-ratchet') return checkTreeRatchet(value);
  if (!value) throw new Error(usage());
  if (mode === '--file') {
    const message = fs
      .readFileSync(path.resolve(value), 'utf8')
      .split(/\r?\n/u)
      .filter((line) => !line.startsWith('#'))
      .join('\n');
    return containsSensitiveTerm(message) ? ['提交消息'] : [];
  }
  if (mode === '--range') return [...checkCommitMessages(value), ...checkAddedContent(value)];
  if (mode === '--pr-event') return checkPullRequestEvent(value);
  throw new Error(usage());
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (invokedPath === import.meta.url) {
  try {
    const violations = run(process.argv.slice(2));
    if (violations.length > 0) {
      // 只列位置，不回显命中的词，CI 日志是公开的。
      const heading = process.argv[2] === '--tree-ratchet' ? '竞品提及比基线多，或基线文件无效' : '以下位置含有竞品信息，请改用中性说法';
      console.error(`\n公开仓库红线：${heading}：\n${violations.map((v) => `  ${v}`).join('\n')}\n`);
      process.exit(1);
    }
  } catch (error) {
    console.error(`\n竞品信息检查失败：${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  }
}
