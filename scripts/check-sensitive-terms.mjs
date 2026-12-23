import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// 公开仓库红线：提交消息、PR 标题与正文、代码、注释、文档里不得出现竞品信息。
// 名单只以 SHA-256 摘要入库，脚本与 CI 日志都不会写出明文；命中时只报位置。
// 增删词条：把小写词条的 sha256 十六进制摘要加进来，长度写在 length 里。
export const TERM_DIGESTS = [
  { length: 6, sha256: '8a88fbb234ec0452991a71276cb1be9e6aca02cafbe4718831d165373b968a9b' },
  { length: 6, sha256: 'ea48b1b43f89e01d9236c8243f91285eeeaa249eba5902e64ed7ff1048e70e85' },
  { length: 8, sha256: 'f39ebf80473271f8697742c53d5549d9d240f54982521a0b1f4616cb894cea17' },
];

/** 存量棘轮的基线。旧版按文件记录含名单词的路径，`--range` 对照旧提交时要跳过它。 */
const RATCHET_BASELINE = 'docs/architecture/sensitive-terms-baseline.json';

const DIGEST_SET = new Set(TERM_DIGESTS.map((term) => term.sha256));
const LENGTHS = [...new Set(TERM_DIGESTS.map((term) => term.length))];

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * 是否含名单词条。按 [a-z0-9] 连续段切分后逐个子串比对摘要，所以驼峰、
 * 下划线、连字符拼接以及紧贴中文的写法都能命中。
 */
export function containsSensitiveTerm(text, digests = DIGEST_SET, lengths = LENGTHS) {
  const runs = String(text || '').toLowerCase().match(/[a-z0-9]+/gu) || [];
  for (const run of runs) {
    for (const length of lengths) {
      for (let start = 0; start + length <= run.length; start += 1) {
        if (digests.has(sha256(run.slice(start, start + length)))) return true;
      }
    }
  }
  return false;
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

/** diff 文件头里的新路径；`/dev/null`（文件被删）返回 null。 */
export function patchPath(raw) {
  if (raw === '/dev/null') return null;
  const unquoted = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
  return unquoted.startsWith('b/') ? unquoted.slice(2) : unquoted;
}

/** 一行里真正命中名单的字母数字段。 */
export function sensitiveRuns(text, digests = DIGEST_SET, lengths = LENGTHS) {
  const runs = String(text || '').toLowerCase().match(/[a-z0-9]+/gu) || [];
  return runs.filter((run) => containsSensitiveTerm(run, digests, lengths));
}

/** 合并基点上已经出现过的敏感行。拆文件、搬文件时，这些行会在新路径上再次出现。 */
function mergeBaseSensitiveLines(range) {
  const diff = diffRange(range);
  const [left, right] = diff.split('...');
  const base = git(['merge-base', left, right || left]).trim();
  const bag = new Map();
  for (const file of git(['ls-tree', '-r', '--name-only', base]).split('\n')) {
    if (!file || file === RATCHET_BASELINE) continue;
    let content;
    try {
      content = git(['show', `${base}:${file}`]);
    } catch {
      continue;
    }
    if (content.includes('\0')) continue;
    for (const line of content.split(/\r?\n/u)) {
      if (!containsSensitiveTerm(line)) continue;
      const key = normalizeSensitiveLine(line);
      bag.set(key, (bag.get(key) || 0) + 1);
    }
  }
  return bag;
}

/** 合并基点里已经出现过的敏感标识。新文档若只是登记这些既有标识，不算引入新名称。 */
function mergeBaseSensitiveRuns(range) {
  const diff = diffRange(range);
  const [left, right] = diff.split('...');
  const base = git(['merge-base', left, right || left]).trim();
  const runs = new Set();
  for (const file of git(['ls-tree', '-r', '--name-only', base]).split('\n')) {
    if (!file || file === RATCHET_BASELINE) continue;
    for (const run of sensitiveRuns(file)) runs.add(run);
    let content;
    try {
      content = git(['show', `${base}:${file}`]);
    } catch {
      continue;
    }
    if (content.includes('\0')) continue;
    for (const run of sensitiveRuns(content)) runs.add(run);
  }
  return runs;
}

/** 范围内新增的行与新增或改名后的文件路径；删除或原样保留已有内容不算违规。 */
function checkAddedContent(range) {
  const violations = [];
  const diff = diffRange(range);
  for (const file of git(['diff', '--name-only', '-z', '--diff-filter=AR', diff]).split('\0')) {
    if (file && containsSensitiveTerm(file)) violations.push(`文件路径 ${redact(file)}`);
  }
  // 已有的提及不追究：改动一行原本就含名单词的内容（例如改错字）不算新增，
  // 只有某个文件里含名单词的新增行多于删去的含名单词的行时，才把多出来的报出来。
  // 文件拆到新路径时，旧路径的删除行记在另一个文件上，所以还要对照合并基点：
  // 基点里已经有的同一行（忽略空白）按出现次数抵扣，超出的次数仍算新增。
  const existing = mergeBaseSensitiveLines(range);
  const existingRuns = mergeBaseSensitiveRuns(range);
  const files = new Map();
  let entry = null;
  let line = 0;
  let inHunk = false;
  for (const text of git(['-c', 'core.quotePath=false', 'diff', '--unified=0', '--no-color', '--no-ext-diff', diff]).split('\n')) {
    if (text.startsWith('diff --git ')) {
      inHunk = false;
      entry = null;
    } else if (!inHunk && text.startsWith('--- ')) {
      continue;
    } else if (!inHunk && text.startsWith('+++ ')) {
      // 含引号、制表符等的路径仍会被 git 加引号；只用于报位置，取不准也照样扫内容。
      const file = patchPath(text.slice(4));
      // 基线只登记已经存在的路径，树扫描本来就跳过它，避免基线自己命中。
      entry = file === null || file === RATCHET_BASELINE ? null : { file, added: [], removed: 0 };
      if (entry) files.set(file, entry);
    } else if (text.startsWith('@@')) {
      inHunk = true;
      const match = /\+(\d+)/u.exec(text);
      line = match ? Number(match[1]) : 0;
    } else if (inHunk && text.startsWith('+')) {
      if (entry && containsSensitiveTerm(text.slice(1))) entry.added.push({ line, text: text.slice(1) });
      line += 1;
    } else if (inHunk && text.startsWith('-')) {
      if (entry && containsSensitiveTerm(text.slice(1))) entry.removed += 1;
    }
  }
  for (const { file, added, removed } of files.values()) {
    for (const item of added.slice(removed)) {
      const key = normalizeSensitiveLine(item.text);
      const seen = existing.get(key) || 0;
      if (seen > 0) {
        existing.set(key, seen - 1);
        continue;
      }
      // 架构清单和兼容常量必须写出代码里已经存在的标识，否则另一道门禁会红。
      // 这些片段在合并基点已经出现过，这一行没有引入新的名称。
      const runs = sensitiveRuns(item.text);
      if (runs.length > 0 && runs.every((run) => existingRuns.has(run))) continue;
      violations.push(`${redact(file)}:${item.line}`);
    }
  }
  return violations;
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
    const hits = findSensitiveLines(content.toString('utf8'));
    if (hits.length > 0) bump(file, hits.length);
  }
  return counts;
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
 * 棘轮：存量不追究，只核全仓库的总数。
 *
 * 清理存量要改名并迁移已落库的标识符，需要先拍板；在那之前总数不许变多。
 * 变少也要报，要求收紧基线，否则下次加回同样数量不会红（ADR-ARCH-513）。
 * 只记总数、不按文件记：搬文件、拆文件时总数不变，不该让人去同步基线。
 * 「删一处、别处加一处」总数看不出来，由 CI 对每个 PR 跑的 `--range` 拦。
 *
 * @param {Map<string, number>} counts `countTree()` 的返回值
 */
export function ratchetViolations(counts, baseline) {
  const problems = validateBaseline(baseline);
  if (problems.length > 0) return problems;
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  if (total === baseline.total) return [];
  if (total < baseline.total) {
    return [
      `存量从 ${baseline.total} 降到 ${total}，请把 ${RATCHET_BASELINE} 的 total 改成 ${total}` +
      '（否则下次加回同样数量不会红）',
    ];
  }
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, TOP_FILES);
  return [
    `总数从 ${baseline.total} 升到 ${total}，多了 ${total - baseline.total} 处；` +
    '要看是哪几行新增的，提交后跑 node scripts/check-sensitive-terms.mjs --range origin/main..HEAD' +
    '（它不报只用到已有标识的行；没有输出时对照下面的文件看 git diff）',
    `命中最多的文件：${top.map(([file, count]) => `${redact(file)}（${count}）`).join('、')}`,
  ];
}

function checkTreeRatchet(baselinePath) {
  const baseline = JSON.parse(fs.readFileSync(path.resolve(baselinePath), 'utf8'));
  return ratchetViolations(countTree(), baseline);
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
    '  node scripts/check-sensitive-terms.mjs --tree-ratchet <基线>  # 存量总数不许变多，变少要收紧',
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
      const heading = process.argv[2] === '--tree-ratchet' ? '竞品提及的存量与基线不符' : '以下位置含有竞品信息，请改用中性说法';
      console.error(`\n公开仓库红线：${heading}：\n${violations.map((v) => `  ${v}`).join('\n')}\n`);
      process.exit(1);
    }
    if (process.argv[2] === '--tree-ratchet') {
      const { total } = JSON.parse(fs.readFileSync(path.resolve(process.argv[3]), 'utf8'));
      console.log(`公开仓库红线棘轮通过：存量 ${total} 处，与基线一致。`);
    }
  } catch (error) {
    console.error(`\n竞品信息检查失败：${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  }
}
