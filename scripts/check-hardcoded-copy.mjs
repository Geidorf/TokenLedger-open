// 硬编码文案门禁：`src/**` 与 `apps/android/**` 里不得**新增**含中文的字符串字面量。
//
// 两个表面各有一份基线：桌面（`hardcoded-copy-baseline.json`，616 条 / 22 文件）与
// 安卓（`android-copy-baseline.json`，约 1,6xx 条 / 1xx 文件）。安卓**要不要跟随界面语言是产品决定**，
// 但「别再变多」不需要等那个决定——这正是棘轮存在的意义（ADR-ARCH-116）。
//
// 为什么是「不得新增」而不是「必须为零」：`FULLY_LOCALIZED` 是白名单制，新文件默认不在里面，
// 于是漏掉了最顶层与最边缘的文件（`App.tsx` 就是这样漏了 14 处，见 ADR-ARCH-115）。
// 一次性清零需要给 100+ 条文案补英文，不适合和结构治理混在一批；但**继续增长**必须被拦住。
//
// 做法是棘轮（ratchet）：基线文件记录每个文件当前的条数，门禁只拦「超过基线」。
// 迁移某个文件后把它的基线调低（或删掉该条目），棘轮就再也退不回去。
//
// 桌面后端（`src-tauri/src`）没有基线：中文必须写成中英两句（`language.rs` 的 `msg!`、`pick!`、
// `Text::new`），英文那句不许带中文；少数不给用户看的例外列在 `RUST_COPY_EXEMPT`，数目要对得上。
//
// 用 TypeScript 编译器取字符串字面量而不是正则：注释里的中文、正则字面量、模板串的
// 静态片段要区别对待，正则做不到这一点。

import fs from 'node:fs';
import path from 'node:path';
import { collectFiles } from './collect-files.mjs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { rustProductionSources } from './check-architecture.mjs';

export const BASELINE_PATH = 'docs/architecture/hardcoded-copy-baseline.json';
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;

/**
 * 不参与统计的路径。
 *
 * - `src/i18n/`：文案表本身；
 * - `*.test.ts(x)`：测试夹具；
 * - `src/devMock*.ts`、`src/features/gateway/devMock.ts`：开发 mock 的样例数据
 *   （它们模拟的是后端返回，不是界面文案；真要说语言，也由被模拟的那一侧决定）；
 * - `src/prototypes/`：设计验证页，其去留本身是待拍板项（backlog「设计验证页是否保留」），
 *   在它定下来之前不该被文案门禁绑住。
 */
const SKIP = [
  /^src\/i18n\//u,
  /\.test\.tsx?$/u,
  /^src\/devMock[^/]*\.ts$/u,
  /^src\/features\/[^/]+\/devMock\.ts$/u,
  /^src\/prototypes\//u,
];

/** 收集一个文件里所有含中文的字符串字面量（含模板串的静态片段）。 */
export function chineseLiterals(source, fileName = 'x.tsx') {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits = [];
  const visit = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (CJK.test(node.text)) hits.push(node.text);
    } else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (CJK.test(node.text)) hits.push(node.text);
    } else if (ts.isJsxText(node)) {
      if (CJK.test(node.text)) hits.push(node.text.trim());
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return hits;
}

/**
 * 模块级表里直接调 `t()` 的写法。
 *
 * `t()` 在调用那一刻求值；写在 `const TABLE = { a: t('k') }` 里就等于在模块加载时把语言
 * 冻住——用户切到英文后这些标签仍是中文，直到整页重载。正确写法是 `localized({ a: 'k' })`，
 * 它返回 getter，每次读取才查词表。
 *
 * 只看对象/数组字面量：`const f = () => t('k')` 是函数，调用发生在渲染时，不是加载时。
 * 这是「看起来能跑、只在切换语言时才错」的一类 bug，默认语言下跑的测试也发现不了。
 */
export function frozenLanguageTables(source, fileName = 'x.tsx') {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  // 函数体（含 getter/method）里的 `t()` 是「读取时才求值」，正是正确写法，不往下走。
  const isFunctionLike = (node) => ts.isArrowFunction(node) || ts.isFunctionExpression(node)
    || ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node);
  const callsT = (node) => {
    let found = false;
    const walk = (current) => {
      if (found) return;
      if (ts.isCallExpression(current) && ts.isIdentifier(current.expression) && current.expression.text === 't') {
        found = true;
        return;
      }
      if (isFunctionLike(current)) return;
      ts.forEachChild(current, walk);
    };
    walk(node);
    return found;
  };
  const unwrap = (node) => {
    let current = node;
    while (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current)) {
      current = current.expression;
    }
    return current;
  };
  const hits = [];
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!declaration.initializer) continue;
      const literal = unwrap(declaration.initializer);
      if (!ts.isObjectLiteralExpression(literal) && !ts.isArrayLiteralExpression(literal)) continue;
      if (!callsT(literal)) continue;
      hits.push({
        name: declaration.name.getText(file),
        line: file.getLineAndCharacterOfPosition(declaration.getStart(file)).line + 1,
      });
    }
  }
  return hits;
}

/**
 * 源码里自己拼的 locale 三元组：`getLang() === 'en' ? 'en-US' : 'zh-CN'`。
 *
 * `utils/format.ts` 的 `localeForLang(lang)` 就是这件事的唯一实现，但它在 5 处被内联重写。
 * 这类复制没有症状：每份都对，只是下次改 locale 规则时要找齐所有副本。
 *
 * 判据只认「同一行里同时出现 en-US 与 zh-CN」——即那种三元组；
 * 单独写一个 `localeCompare(x, 'zh-CN')` 不报（排序用的 collation 与界面语言是两件事）。
 */
export function inlineLocaleTernaries(source, fileName = 'x.tsx') {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits = [];
  const visit = (node) => {
    if (ts.isConditionalExpression(node)) {
      const text = node.getText(file);
      if (text.includes('en-US') && text.includes('zh-CN')) {
        hits.push({ line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, text });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return hits;
}

/** 走目录，收集所有参与统计的源文件（相对 root 的 posix 路径 → 条数）。 */
export const ANDROID_BASELINE_PATH = 'docs/architecture/android-copy-baseline.json';

/**
 * Kotlin 里含中文的字符串字面量条数。
 *
 * 不走 TypeScript 编译器（它对 `.kt` 没有解析器），改用「先剥注释再找字面量」：
 * Kotlin 的注释里中文极多，不剥会把注释算进去；行注释与块注释（含 KDoc）都要处理。
 * 转义引号与字符串模板（`"${x}"`）按字面量处理，不做语义解析——这里只需要一个稳定的计数。
 */
export function kotlinChineseLiterals(source) {
  let text = source;
  // 块注释（含 KDoc）先整体去掉，避免里面的 `//` 与引号干扰。
  text = text.replace(/\/\*[\s\S]*?\*\//gu, ' ');
  // 行注释：只在「不在字符串里」的位置生效，简化做法是先按行切、丢掉 `//` 之后的部分，
  // 再用原始引号做配对校验（含 `//` 的字符串在这里极少，且会被下面的配对检查兜住）。
  const withoutLineComments = text
    .split(String.fromCharCode(10))
    .map((line) => {
      const index = line.indexOf('//');
      if (index < 0) return line;
      const before = line.slice(0, index);
      // 引号数为偶数才认为 `//` 在字符串外。
      return (before.match(/"/gu) ?? []).length % 2 === 0 ? before : line;
    })
    .join(String.fromCharCode(10));

  const CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;
  let count = 0;
  let index = 0;
  while (index < withoutLineComments.length) {
    if (withoutLineComments[index] !== '"') {
      index += 1;
      continue;
    }
    // 三引号原生串
    const raw = withoutLineComments.startsWith('"""', index);
    const quote = raw ? '"""' : '"';
    let cursor = index + quote.length;
    let closed = false;
    while (cursor < withoutLineComments.length) {
      if (withoutLineComments[cursor] === '\\') {
        cursor += 2;
        continue;
      }
      if (withoutLineComments.startsWith(quote, cursor)) {
        cursor += quote.length;
        closed = true;
        break;
      }
      cursor += 1;
    }
    if (!closed) break;
    const body = withoutLineComments.slice(index + quote.length, cursor - quote.length);
    if (CJK_PATTERN.test(body)) count += 1;
    index = cursor;
  }
  return count;
}

/** 逐文件统计安卓 main 源集里的中文文案条数。 */
export function scanAndroidDirectory(root) {
  const counts = {};
  const base = path.join(root, 'apps', 'android', 'app', 'src', 'main');
  for (const full of collectFiles(base, { accept: (name) => name.endsWith('.kt') })) {
    const relative = path.relative(root, full).replaceAll('\\', '/');
    const hits = kotlinChineseLiterals(fs.readFileSync(full, 'utf8'));
    if (hits) counts[relative] = hits;
  }
  return counts;
}

/** 汉字与全角标点：英文句子里两样都不该有。 */
const CJK_TEXT = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/u;
const RUST_LITERAL = String.raw`(?:r(#*)"[\s\S]*?"\1|"(?:[^"\\]|\\[\s\S])*")`;

/** 后端里允许只写中文的地方：路径前缀（相对 `src-tauri/src`）、条数与原因。 */
export const RUST_COPY_EXEMPT = [
  { file: 'wallpaper/', reason: '原生壁纸固定中文（ADR-ARCH-581）' },
  { file: 'mcp/', reason: 'MCP 给模型看，契约固定中文（docs/mcp.md）' },
  { file: 'gateway/routing.rs', count: 2, reason: '认上游报错里的「余额」「额度」，不是文案' },
];

/**
 * 一段 Rust 生产代码（注释与测试已去掉）里没有写成中英两句的中文：
 * `bare` 是只有中文的字面量，`english` 是英文那句里带着中文的。日志宏不算，日志不给用户看。
 */
export function rustCopyProblems(source) {
  const problems = { bare: [], english: [] };
  const rest = source
    .replace(new RegExp(String.raw`\blog::\w+!\(\s*${RUST_LITERAL}`, 'gu'), ' ')
    .replace(new RegExp(String.raw`(?:\bmsg!|\bpick!|\bText::new)\(\s*${RUST_LITERAL}\s*,\s*(${RUST_LITERAL.replace(String.raw`\1`, String.raw`\3`)})`, 'gu'), (_, _hash, english) => {
      if (CJK_TEXT.test(english)) problems.english.push(english);
      return ' ';
    });
  for (const [literal] of rest.matchAll(new RegExp(`${RUST_LITERAL}|'(?:[^'\\\\]|\\\\.)'`, 'gu'))) {
    if (literal.length > 3 && CJK_TEXT.test(literal)) problems.bare.push(literal);
  }
  return problems;
}

/** 扫桌面后端，返回要报的问题（一行一条）。 */
export function scanRustCopy(root) {
  const found = [];
  const seen = new Map();
  for (const { relative, raw } of rustProductionSources(root, (file) => fs.readFileSync(file, 'utf8'))) {
    const { bare, english } = rustCopyProblems(raw);
    for (const text of english) found.push(`src-tauri/src/${relative}: 英文那句里有中文：${text}`);
    const exempt = RUST_COPY_EXEMPT.find(({ file }) => (file.endsWith('/') ? relative.startsWith(file) : relative === file));
    if (!exempt) for (const text of bare) found.push(`src-tauri/src/${relative}: 只写了中文：${text}`);
    else if (exempt.count !== undefined) seen.set(exempt.file, bare.length);
  }
  for (const { file, count } of RUST_COPY_EXEMPT) {
    if (count !== undefined && (seen.get(file) ?? 0) !== count) {
      found.push(`src-tauri/src/${file}: 只写中文的有 ${seen.get(file) ?? 0} 条，RUST_COPY_EXEMPT 里登记的是 ${count} 条`);
    }
  }
  return found;
}

export function scanDirectory(root) {
  const counts = {};
  for (const full of collectFiles(path.join(root, 'src'), { accept: (name) => /\.tsx?$/u.test(name) })) {
    const relative = path.relative(root, full).replaceAll('\\', '/');
    if (SKIP.some((pattern) => pattern.test(relative))) continue;
    const hits = chineseLiterals(fs.readFileSync(full, 'utf8'), relative);
    if (hits.length) counts[relative] = hits.length;
  }
  return counts;
}

/**
 * 比对当前计数与基线。
 *
 * @returns {{regressions: {file: string, count: number, baseline: number}[], improvements: string[]}}
 */
export function compareBaseline(current, baseline) {
  const regressions = [];
  const improvements = [];
  for (const [file, count] of Object.entries(current)) {
    const allowed = baseline[file] ?? 0;
    if (count > allowed) regressions.push({ file, count, baseline: allowed });
  }
  for (const [file, allowed] of Object.entries(baseline)) {
    const count = current[file] ?? 0;
    if (count < allowed) improvements.push(file);
  }
  return { regressions, improvements };
}

/**
 * 校验基线文件本身是否合法。
 *
 * 起因：一次手误把基线的键写成了 `src/App.tsx,1` 这种 `Object.entries(array)` 的产物，
 * 值变成 0..7。门禁当时**照样通过**——因为每个文件的「基线」都变成了 0 或个位数，
 * 而棘轮只拦「超过基线」。**基线坏了，棘轮就静默失效**，比不装还危险。
 */
export function validateBaseline(baseline, options = {}) {
  const problems = [];
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)) {
    return ['基线必须是一个对象'];
  }
  const prefix = options.prefix ?? 'src/';
  const extension = options.extension ?? /\.tsx?$/u;
  for (const [file, count] of Object.entries(baseline)) {
    if (!file.startsWith(prefix) || !extension.test(file) || file.includes(',')) {
      problems.push(`基线里的键不像源码路径：${file}`);
    }
    if (!Number.isInteger(count) || count <= 0) {
      problems.push(`基线里的条数必须是正整数：${file} = ${count}`);
    }
  }
  return problems;
}

/** 扫全部参与统计的源文件，找出内联的 en-US / zh-CN 三元组。 */
export function scanInlineLocales(root) {
  const found = [];
  for (const full of collectFiles(path.join(root, 'src'), { accept: (name) => /\.tsx?$/u.test(name) })) {
    const relative = path.relative(root, full).replaceAll('\\', '/');
    if (SKIP.some((pattern) => pattern.test(relative))) continue;
    // localeForLang 本身就在这里定义，它当然是「一处三元组」。
    if (relative === 'src/utils/format.ts') continue;
    for (const hit of inlineLocaleTernaries(fs.readFileSync(full, 'utf8'), relative)) {
      found.push({ file: relative, ...hit });
    }
  }
  return found;
}

/** 扫全部参与统计的源文件，找出模块级表里直接调 `t()` 的写法。 */
export function scanFrozenTables(root) {
  const found = [];
  for (const full of collectFiles(path.join(root, 'src'), { accept: (name) => /\.tsx?$/u.test(name) })) {
    const relative = path.relative(root, full).replaceAll('\\', '/');
    if (SKIP.some((pattern) => pattern.test(relative))) continue;
    for (const hit of frozenLanguageTables(fs.readFileSync(full, 'utf8'), relative)) {
      found.push({ file: relative, ...hit });
    }
  }
  return found;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const current = scanDirectory(root);
  const baselineFile = path.join(root, BASELINE_PATH);
  const baseline = fs.existsSync(baselineFile)
    ? JSON.parse(fs.readFileSync(baselineFile, 'utf8'))
    : {};
  const baselineProblems = validateBaseline(baseline);
  if (baselineProblems.length) {
    for (const problem of baselineProblems) console.error(`${BASELINE_PATH}: ${problem}`);
    console.error('基线文件已损坏——棘轮会因此静默失效，请先修好它。');
    return 1;
  }
  const { regressions, improvements } = compareBaseline(current, baseline);

  const rustProblems = scanRustCopy(root);
  if (rustProblems.length) {
    for (const problem of rustProblems) console.error(problem);
    console.error(
      `文案门禁失败：桌面后端有 ${rustProblems.length} 处文字没有写成中英两句。`
      + '请用 src-tauri/src/language.rs 的 msg! / pick! / Text::new。',
    );
    return 1;
  }

  const inlineLocales = scanInlineLocales(root);
  if (inlineLocales.length) {
    for (const { file, line } of inlineLocales) {
      console.error(`${file}:${line}: 自己拼了 en-US / zh-CN 三元组`);
    }
    console.error(
      `文案门禁失败：${inlineLocales.length} 处内联了 locale 三元组。`
      + '请改用 src/utils/format.ts 的 localeForLang(getLang())。',
    );
    return 1;
  }

  const frozen = scanFrozenTables(root);
  if (frozen.length) {
    for (const { file, name, line } of frozen) {
      console.error(`${file}:${line}: 模块级表 ${name} 在加载时就调了 t()，语言会被冻住。`);
    }
    console.error(
      `文案门禁失败：${frozen.length} 处模块级表直接调用 t()。`
      + '请改用 src/i18n 的 localized({ ... })，它返回 getter，每次读取才查词表。',
    );
    return 1;
  }

  // 安卓表面：同一套棘轮语义，另一份基线。
  const androidCurrent = scanAndroidDirectory(root);
  const androidBaselineFile = path.join(root, ANDROID_BASELINE_PATH);
  const androidBaseline = fs.existsSync(androidBaselineFile)
    ? JSON.parse(fs.readFileSync(androidBaselineFile, 'utf8'))
    : {};
  const androidBaselineProblems = validateBaseline(androidBaseline, { prefix: 'apps/android/', extension: /\.kt$/u });
  if (androidBaselineProblems.length) {
    for (const problem of androidBaselineProblems) console.error(`${ANDROID_BASELINE_PATH}: ${problem}`);
    console.error('基线文件已损坏——棘轮会因此静默失效，请先修好它。');
    return 1;
  }
  const androidComparison = compareBaseline(androidCurrent, androidBaseline);
  if (androidComparison.improvements.length) {
    console.log(
      `安卓文案比基线少了 ${androidComparison.improvements.length} 个文件——`
      + `请把 ${ANDROID_BASELINE_PATH} 里对应条目调低或删除，棘轮才会真正收紧。`,
    );
  }
  if (androidComparison.regressions.length) {
    for (const { file, count, baseline: allowed } of androidComparison.regressions) {
      console.error(`${file}: ${count} 条含中文的字面量，安卓基线是 ${allowed} 条。`);
    }
    console.error(
      `安卓文案门禁失败：${androidComparison.regressions.length} 个文件新增了中文文案。`
      + '安卓要不要跟随界面语言是产品决定，但**别再变多**不需要等那个决定——'
      + '请走 res/values*/strings.xml，或先把决定拍下来再调基线。',
    );
    return 1;
  }

  const total = Object.values(current).reduce((sum, count) => sum + count, 0);
  const androidTotal = Object.values(androidCurrent).reduce((sum, count) => sum + count, 0);
  if (improvements.length) {
    console.log(
      `硬编码文案比基线少了 ${improvements.length} 个文件（${improvements.join('、')}）——`
      + `请把 ${BASELINE_PATH} 里对应条目调低或删除，棘轮才会真正收紧。`,
    );
  }
  if (!regressions.length) {
    console.log(
      `硬编码文案门禁通过：桌面 ${Object.keys(current).length} 个文件、${total} 条；`
      + `安卓 ${Object.keys(androidCurrent).length} 个文件、${androidTotal} 条，均未超过基线。`,
    );
    return 0;
  }
  for (const { file, count, baseline: allowed } of regressions) {
    console.error(`${file}: ${count} 条含中文的字面量，基线是 ${allowed} 条。`);
  }
  console.error(
    `硬编码文案门禁失败：${regressions.length} 个文件新增了中文文案。`
    + '界面文案请走 src/i18n（中英两表都要加），不要写在组件里。',
  );
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
