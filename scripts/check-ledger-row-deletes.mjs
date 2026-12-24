// 账本删行判据：Rust 代码里每一处删除 `token_logs` 行（或整表）的语句都要登记。
//
// 为什么值得单独一条判据：账本的价值之一是「源日志没了，账本还在」。历史上 schema v2、v10、
// v12 的升级直接删掉某个工具的全部行，靠下一次扫描从源日志重建；源日志已被上游工具清理的
// 用户，这部分历史就永久没了。升级前现在会自动留快照（`src-tauri/src/db/upgrade_snapshot.rs`），
// 但快照是兜底，不是许可：以后的升级不得删除无法从源重建的行。
//
// 判据做的事：扫 `src-tauri/src/**/*.rs` 的非测试代码（测试文件整份不看；内联的
// `#[cfg(test)] mod … { … }` 只跳过这个模块花括号以内的范围，模块后面的代码照常查），找出 `DELETE FROM token_logs`、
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

/**
 * 把 Rust 源码按字符分成三类：代码、字符串（含字符字面量）、注释。返回与源码等长的数组，
 * 取值 `'code'`、`'string'`、`'comment'`。认得普通字符串与转义、原始字符串（`r"…"`、`r#"…"#`，
 * 带 `b` / `c` 前缀的也算）、字符字面量与生命周期的区别、`//` 行注释和可嵌套的块注释。
 * 这不是完整的 Rust 词法分析，只保证花括号配对与「语句是不是写在注释里」判断得对。
 */
export function classify(source) {
  const kinds = new Array(source.length).fill('code');
  const mark = (from, to, kind) => kinds.fill(kind, from, Math.min(to, source.length));
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', index);
      const stop = end === -1 ? source.length : end;
      mark(index, stop, 'comment');
      index = stop;
    } else if (char === '/' && next === '*') {
      let depth = 1;
      let cursor = index + 2;
      while (cursor < source.length && depth > 0) {
        if (source.startsWith('/*', cursor)) { depth += 1; cursor += 2; }
        else if (source.startsWith('*/', cursor)) { depth -= 1; cursor += 2; }
        else cursor += 1;
      }
      mark(index, cursor, 'comment');
      index = cursor;
    } else if (char === '"') {
      let cursor = index + 1;
      while (cursor < source.length && source[cursor] !== '"') cursor += source[cursor] === '\\' ? 2 : 1;
      mark(index, cursor + 1, 'string');
      index = cursor + 1;
    } else if (/[bcr]/u.test(char) && !/\w/u.test(source[index - 1] ?? '') && /^(?:br|cr|r)#*"/u.test(source.slice(index, index + 260))) {
      const [opening, hashes] = /^(?:br|cr|r)(#*)"/u.exec(source.slice(index, index + 260));
      const close = source.indexOf(`"${hashes}`, index + opening.length);
      const stop = close === -1 ? source.length : close + 1 + hashes.length;
      mark(index, stop, 'string');
      index = stop;
    } else if (char === "'") {
      // 字符字面量：'x'、'\n'、'\u{1F600}'；其余的单引号是生命周期或标签。
      const literal = /^'(?:\\(?:u\{[0-9a-fA-F_]{1,8}\}|x[0-9a-fA-F]{2}|.)|[^\\'\n])'/u.exec(source.slice(index, index + 16));
      if (literal) {
        mark(index, index + literal[0].length, 'string');
        index += literal[0].length;
      } else index += 1;
    } else index += 1;
  }
  return kinds;
}

/** 只留某几类字符，其余换成空格（换行保留），位置与源码一一对应。 */
function keep(source, kinds, wanted) {
  let out = '';
  for (let index = 0; index < source.length; index += 1) {
    out += wanted.includes(kinds[index]) || source[index] === '\n' ? source[index] : ' ';
  }
  return out;
}

// `#[cfg(test)]`，后面可以再跟别的属性，然后是 `mod 名字 {`。只在「代码」那一层上匹配，
// 所以写在字符串或注释里的同样文字不算。
const TEST_MODULE = /#\s*\[\s*cfg\s*\(\s*test\s*\)\s*\](?:\s*#\s*\[[^\]]*\])*\s*(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+\w+\s*\{/gu;

/**
 * 内联测试模块（`#[cfg(test)] mod … { … }`）在源码里的范围，`[起, 止)`。只到这个模块自己的
 * 右花括号为止：模块后面的代码照常要查。花括号在「代码」层上配对，字符串与注释里的不算。
 * 右花括号找不到（文件写坏了）时不返回这个范围，宁可多查。
 */
export function testModuleRanges(source, kinds = classify(source)) {
  const code = keep(source, kinds, ['code']);
  const ranges = [];
  TEST_MODULE.lastIndex = 0;
  for (let match = TEST_MODULE.exec(code); match; match = TEST_MODULE.exec(code)) {
    let depth = 0;
    let end = -1;
    for (let index = match.index + match[0].length - 1; index < code.length; index += 1) {
      if (code[index] === '{') depth += 1;
      else if (code[index] === '}' && (depth -= 1) === 0) { end = index + 1; break; }
    }
    if (end === -1) break;
    ranges.push([match.index, end]);
    TEST_MODULE.lastIndex = end;
  }
  return ranges;
}

/** 去掉内联测试模块（只去掉模块本身的范围）与全部注释；字符串原样保留。 */
export function productionCode(source) {
  const kinds = classify(source);
  for (const [from, to] of testModuleRanges(source, kinds)) kinds.fill('comment', from, to);
  return keep(source, kinds, ['code', 'string']);
}

/**
 * 一个源文件里的删行语句，按出现顺序。语句取到所在字符串结束，空白压成一个空格；
 * Rust 的行尾续行（反斜杠加换行）先接起来，拆成两行写躲不开。
 */
export function findStatements(source) {
  const code = productionCode(source).replace(/\\\r?\n\s*/gu, '');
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
