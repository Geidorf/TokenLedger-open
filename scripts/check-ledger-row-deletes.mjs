// 账本删行判据：Rust 代码里每一处删除 `token_logs` 行（或整表）的语句都要登记。
//
// 为什么值得单独一条判据：账本的价值之一是「源日志没了，账本还在」。历史上 schema v2、v10、
// v12 的升级直接删掉某个工具的全部行，靠下一次扫描从源日志重建；源日志已被上游工具清理的
// 用户，这部分历史就永久没了。升级前现在会自动留快照（`src-tauri/src/db/upgrade_snapshot.rs`），
// 但快照是兜底，不是许可：以后的升级不得删除无法从源重建的行。
//
// 判据做的事：扫 `src-tauri/src/**/*.rs` 的非测试代码，找出 `DELETE FROM token_logs`、
// `DROP TABLE token_logs`、`ALTER TABLE token_logs RENAME`，与登记表逐条对账。多一条、少一条都失败。
//
// 新增一条的豁免登记方式：在 `scripts/ledger-row-deletes.json` 的 `entries` 里加一项，写明
// `file`、`statement`（本判据报出来的那一串）、`count`、`kind` 与 `reason`。`kind` 取值：
//   - `migration-legacy`：既有的历史升级步骤，只有 v2、v10、v12 三处，不得新增；
//   - `rebuilt-in-transaction`：同一事务里先写入替代行再删旧行，`reason` 写明替代行从哪来；
//   - `user-requested`：用户在界面上确认过的清理。
// 登记要过评审：评审人按 `reason` 核对被删的行确实能重建或确实是用户要删的。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectFiles } from './collect-files.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const SOURCE_DIR = 'src-tauri/src';
export const REGISTRY_FILE = 'scripts/ledger-row-deletes.json';
export const KINDS = ['migration-legacy', 'rebuilt-in-transaction', 'user-requested'];
/** 历史删行升级只有这三处；这个数只能减不能加。 */
export const LEGACY_MIGRATION_LIMIT = 3;

// 表名可以带引号，Rust 字符串里引号前还有一个反斜杠。
const OPEN_QUOTE = '\\\\?["\'`\\[]?';
const CLOSE_QUOTE = '["\'`\\]]?';
const TABLE = `(?:main\\s*\\.\\s*)?${OPEN_QUOTE}token_logs\\b`;
const DESTRUCTIVE = new RegExp(
  [
    String.raw`DELETE\s+FROM\s+${TABLE}`,
    String.raw`DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?${TABLE}`,
    String.raw`ALTER\s+TABLE\s+${TABLE}${CLOSE_QUOTE}\s+RENAME\s+TO`,
  ].join('|'),
  'giu',
);

/** 测试文件整份不看：它们删的是夹具库。 */
export const isTestFile = (file) => /(?:^|\/)tests(?:\/|\.rs$)|_tests?\.rs$/u.test(file);

/** 文件末尾的内联测试模块不看；约定是 `#[cfg(test)]` 紧跟 `mod`。 */
export function stripInlineTests(source) {
  const start = source.search(/^#\[cfg\(test\)\]\s*\n\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+\w+\s*\{/mu);
  return start === -1 ? source : source.slice(0, start);
}

/** 去掉 `//` 注释，免得文档里举的例子被当成语句。字符串里的 `//` 不动。 */
function stripLineComments(source) {
  return source
    .split('\n')
    .map((line) => {
      let inString = false;
      for (let index = 0; index < line.length; index += 1) {
        const char = line[index];
        if (char === '\\') index += 1;
        else if (char === '"') inString = !inString;
        else if (!inString && char === '/' && line[index + 1] === '/') return line.slice(0, index);
      }
      return line;
    })
    .join('\n');
}

/**
 * 一个源文件里的删行语句，按出现顺序。语句取到所在字符串结束，空白压成一个空格；
 * Rust 的行尾续行（反斜杠加换行）先接起来，拆成两行写躲不开。
 */
export function findStatements(source) {
  const code = stripLineComments(stripInlineTests(source)).replace(/\\\r?\n\s*/gu, '');
  const found = [];
  for (const match of code.matchAll(DESTRUCTIVE)) {
    const rest = code.slice(match.index);
    const end = rest.search(/[";]/u);
    found.push((end === -1 ? match[0] : rest.slice(0, end)).replace(/\s+/gu, ' ').trim());
  }
  return found;
}

/** 整棵源码树的现状：`文件\t语句` → 次数。 */
export function scan(root = repoRoot) {
  const counts = new Map();
  const files = collectFiles(path.join(root, SOURCE_DIR), {
    accept: (name) => name.endsWith('.rs'),
    relative: true,
    relativeBase: root,
  }).map((file) => file.split(path.sep).join('/')).sort();
  for (const file of files) {
    if (isTestFile(file)) continue;
    for (const statement of findStatements(fs.readFileSync(path.join(root, file), 'utf8'))) {
      const key = `${file}\t${statement}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

/** 现状与登记表对账，返回问题列表（空 = 通过）。 */
export function compare(counts, registry) {
  const problems = [];
  const entries = Array.isArray(registry?.entries) ? registry.entries : [];
  const registered = new Map();
  for (const entry of entries) {
    const where = `${entry.file ?? '?'}: ${entry.statement ?? '?'}`;
    if (!KINDS.includes(entry.kind)) problems.push(`登记项的 kind 不在取值范围内（${KINDS.join('、')}）：${where}`);
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < 10) problems.push(`登记项缺少说明（reason）：${where}`);
    if (!Number.isInteger(entry.count) || entry.count < 1) problems.push(`登记项的 count 必须是正整数：${where}`);
    const key = `${entry.file}\t${entry.statement}`;
    if (registered.has(key)) problems.push(`登记项重复：${where}`);
    registered.set(key, entry);
  }
  const legacy = entries.filter((entry) => entry.kind === 'migration-legacy').reduce((sum, entry) => sum + (entry.count ?? 0), 0);
  if (legacy > LEGACY_MIGRATION_LIMIT) {
    problems.push(`migration-legacy 只登记既有的 ${LEGACY_MIGRATION_LIMIT} 处历史升级，不得新增（现在 ${legacy} 处）。新的升级不得删除无法从源重建的行。`);
  }
  for (const [key, count] of counts) {
    const [file, statement] = key.split('\t');
    const entry = registered.get(key);
    if (!entry) {
      problems.push(
        `未登记的账本删行语句：${file}\n    ${statement}\n`
        + '    升级步骤不得删除无法从源日志重建的行；改成就地改写，或在同一事务里先写入替代行。\n'
        + `    确有理由时在 ${REGISTRY_FILE} 登记（file、statement、count、kind、reason），由评审核对。`,
      );
    } else if (entry.count !== count) {
      problems.push(`${file} 里这条语句出现 ${count} 次，登记的是 ${entry.count} 次：${statement}`);
    }
  }
  for (const [key, entry] of registered) {
    if (!counts.has(key)) problems.push(`登记项在代码里已经找不到，请从 ${REGISTRY_FILE} 删掉：${entry.file}: ${entry.statement}`);
  }
  return problems;
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const registry = JSON.parse(fs.readFileSync(path.join(repoRoot, REGISTRY_FILE), 'utf8'));
  const counts = scan();
  const problems = compare(counts, registry);
  if (problems.length > 0) {
    console.error(`账本删行判据未通过（${problems.length} 项）：\n`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
  } else {
    console.log(`账本删行判据通过：${counts.size} 条删行语句全部已登记。`);
  }
}
