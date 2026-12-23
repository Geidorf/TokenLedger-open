// 「模块公开面」门禁，四条规则：
//   1. 导出的函数/常量必须有人 import（否则是多余的公开面）；
//   2. 组件一律具名导出；`export default` 只留给被整块动态加载或默认导入的模块；
//   3. `src/utils/**` 里的导出函数名不得在 `src/utils/` 之外再导出一份
//      （否则同一个能力有两处实现，改一处不会影响另一处）。
//   4. 样式表里的类名必须有人用：组件删了，它的样式也要跟着删。
//
// 原本只有第一条。第二条是收 `errorText` 时补的：网关页曾有一份自己的三分支判断，
// 与 `src/utils/errorText.ts` 并存，两份都能跑、行为略有不同（不 trim、空串也算文本）。
//
// 起因（ADR-ARCH-135）：`src` 里有 108 个导出函数/常量只在自己文件里出现过。它们不是死代码
// ——本文件内都有用——但每多一个无谓的 `export`，就是接口上多一个别人可以依赖的点。
//
// 判据是零容忍、不需要基线：收干净之后，「这个模块对外提供什么」就等于「别人 import 了什么」。
// 想保留一个暂无外部调用方的导出，就该有理由（例如它是给扩展用的公开 API）；没有理由就去掉
// `export`，需要时再加。
//
// **扫描必须包含 `tests/` 与 `e2e/`**：契约测试住 `tests/`、Playwright 用例住 `e2e/`，
// 两者都是真实调用方。只看 `src/` 会误报十几个。
//
// 只检查函数与常量，不检查类型/接口：类型未被外部引用无害，去掉 `export` 反而让 props
// 更难被测试或调用方引用。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPORTED = /^export (?:async )?(?:function|const|class) (\w+)/gmu;

/**
 * 收集参与统计的源码文件（相对 root 的 posix 路径）。
 *
 * @param {string} root 仓库根
 */
function collectSources(root) {
  const files = [];
  const walk = (dir, filter) => {
    let entries;
    try {
      entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(relative, filter); continue; }
      if (filter.test(entry.name)) files.push(relative);
    }
  };
  walk('src', /\.(ts|tsx)$/u);
  walk('tests', /\.(ts|mts|mjs)$/u);
  walk('e2e', /\.(ts|mts|mjs)$/u);
  return files.sort();
}

/** 源码里所有指向 `file` 的引用（`import … from './x'`、`import('./x')`）。 */
function referencePattern(file) {
  const name = path.posix.basename(file).replace(/\.tsx?$/u, '');
  if (name !== 'index') return new RegExp(`['"][^'"\\n]*/${name}(?:\\.tsx?)?['"]`, 'u');
  const directory = path.posix.basename(path.posix.dirname(file));
  return new RegExp(`['"](?:[^'"\\n]*/${directory}(?:/index)?(?:\\.tsx?)?|\\.)['"]`, 'u');
}

/** 引用 `file` 的源码文本；经 `export * from` 转手的，转手方的引用者也算。 */
function importersOf(file, sources, seen = new Set()) {
  seen.add(file);
  const reference = referencePattern(file);
  const forwarded = new RegExp(`export \\* from ${reference.source}`, 'u');
  return Object.entries(sources).flatMap(([other, text]) => {
    if (seen.has(other) || !reference.test(text)) return [];
    return forwarded.test(text) ? [text, ...importersOf(other, sources, seen)] : [text];
  });
}

/** 测试代码：`*.test.*`、`tests/`、`e2e/`。 */
const isTestCode = (file) => /\.test\.|^(?:tests|e2e)\//u.test(file);

/**
 * 找出没有外部调用方的导出函数/常量：引用了这个文件、又提到这个名字的，才算调用方。
 *
 * `src/hooks/**` 更严：产品代码（含本文件的其他地方）都没提到、只有测试在引用的也算没人用——
 * 产品不再调用的 Hook 会被自己的测试一直养着。本文件里还用着、为测试才导出的不报。
 *
 * 只按名字找会漏：`matches`、`signed` 这类常用词总能在别处碰到一个同名的东西。
 *
 * @param {Record<string, string>} sources 相对路径 → 文本
 * @returns {{file: string, name: string}[]}
 */
export function findUnusedExports(sources) {
  const unused = [];
  for (const [file, source] of Object.entries(sources)) {
    if (!file.startsWith('src/') || /\.test\./u.test(file)) continue;
    const importers = importersOf(file, sources);
    const isHook = file.startsWith('src/hooks/');
    const productImporters = isHook
      ? importersOf(file, Object.fromEntries(Object.entries(sources).filter(([other]) => !isTestCode(other))))
      : importers;
    const code = isHook ? source.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gmu, '') : '';
    for (const [, name] of source.matchAll(EXPORTED)) {
      // 导入路径里的文件名（`./hooks/useOld`）不算提到这个名字。
      const mention = new RegExp(`(?<!/)\\b${name}\\b`, 'u');
      const mentioned = (text) => mention.test(text);
      const usedHere = isHook && importers.some(mentioned) && code.split(mention).length > 2;
      if (!usedHere && !productImporters.some(mentioned)) unused.push({ file, name });
    }
  }
  return unused;
}

/**
 * 找出没人用的默认导出。同一个组件既能具名导入又能默认导入，就是两种写法指向同一件事。
 *
 * @param {Record<string, string>} sources 相对路径 → 文本
 * @returns {string[]}
 */
export function findUnusedDefaultExports(sources) {
  return Object.entries(sources)
    .filter(([file, source]) => file.startsWith('src/') && /^export default /mu.test(source))
    .map(([file]) => file)
    .filter((file) => {
      const quoted = referencePattern(file).source;
      const used = new RegExp(`import\\s+\\w+(?:\\s*,[^;]*?)?\\s+from\\s+${quoted}|import\\(${quoted}\\)(?!\\.then)`, 'u');
      return !Object.entries(sources).some(([other, text]) => other !== file && used.test(text));
    });
}

/**
 * `src/utils/**` 里导出的函数名，在 `src/utils/` 之外是否还有同名导出。
 *
 * 判据只认「同名导出」，不认「功能相似」——后者靠人判断，机器只负责把「同一个名字
 * 出现在两个地方」这种客观事实报出来。收 `errorText` 时就是靠这一条发现的。
 *
 * @param {Record<string, string>} sources 相对路径 → 文本
 * @returns {{name: string, canonical: string, duplicates: string[]}[]}
 */
export function findDuplicatedUtilExports(sources) {
  const byName = new Map();
  for (const [file, source] of Object.entries(sources)) {
    if (!file.startsWith('src/') || /\.test\./u.test(file)) continue;
    for (const match of source.matchAll(/^export (?:async )?function (\w+)/gmu)) {
      if (!byName.has(match[1])) byName.set(match[1], new Set());
      byName.get(match[1]).add(file);
    }
  }
  const duplicated = [];
  for (const [name, files] of byName) {
    const canonical = [...files].filter((file) => file.startsWith('src/utils/'));
    const elsewhere = [...files].filter((file) => !file.startsWith('src/utils/'));
    if (canonical.length > 0 && elsewhere.length > 0) {
      duplicated.push({ name, canonical: canonical.join(', '), duplicates: elsewhere });
    }
  }
  return duplicated.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * 找出样式表里没有任何组件使用的类名。
 *
 * `` `chip-${tone}` `` 这类拼接出来的类名按前缀放行，宁可漏报也不误报。
 *
 * @param {Record<string, string>} stylesheets 相对路径 → 文本
 * @param {Record<string, string>} sources 相对路径 → 文本
 * @returns {{file: string, name: string}[]}
 */
export function findUnusedClasses(stylesheets, sources) {
  const markup = Object.entries(sources)
    .filter(([file]) => file.startsWith('src/') && !/\.test\./u.test(file))
    .map(([, text]) => text)
    .join('\n');
  const words = new Set(markup.match(/[\w-]+/gu));
  const prefixes = [...markup.matchAll(/([\w-]+-)\$\{/gu)].map((match) => match[1]);
  return Object.entries(stylesheets).flatMap(([file, css]) => {
    const selectors = css.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\{[^{}]*\}/gu, '{}');
    const names = new Set([...selectors.matchAll(/\.([A-Za-z_][\w-]*)/gu)].map((match) => match[1]));
    return [...names]
      .filter((name) => !words.has(name) && !prefixes.some((prefix) => name.startsWith(prefix)))
      .map((name) => ({ file, name }));
  });
}

/**
 * 读取目录下的全部源码文本。
 *
 * @param {string} root 仓库根
 * @returns {Record<string, string>}
 */
export function readSources(root) {
  const sources = {};
  for (const file of collectSources(root)) {
    sources[file] = fs.readFileSync(path.join(root, file), 'utf8');
  }
  return sources;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const sources = readSources(root);
  const unused = findUnusedExports(sources);
  const unusedDefaults = findUnusedDefaultExports(sources);
  const duplicated = findDuplicatedUtilExports(sources);
  const stylesheets = Object.fromEntries(['src/index.css', ...fs.readdirSync(path.join(root, 'src/styles')).map((name) => `src/styles/${name}`)]
    .filter((file) => file.endsWith('.css'))
    .map((file) => [file, fs.readFileSync(path.join(root, file), 'utf8')]));
  const unusedClasses = findUnusedClasses(stylesheets, sources);
  if (!unused.length && !unusedDefaults.length && !unusedClasses.length && !duplicated.length) {
    console.log('模块公开面判据通过：每个导出的函数/常量都有外部调用方，默认导出只用于整块加载，utils 的导出名没有第二份实现，样式类都有组件在用。');
    return 0;
  }
  for (const { file, name } of unused) {
    console.error(`${file}: 导出的 ${name} 没有外部调用方`);
  }
  for (const file of unusedDefaults) {
    console.error(`${file}: 默认导出没人用，删掉它，只留具名导出`);
  }
  for (const { file, name } of unusedClasses) {
    console.error(`${file}: .${name} 没有组件在用，删掉这段样式`);
  }
  for (const { name, canonical, duplicates } of duplicated) {
    console.error(`${name}: ${canonical} 已有实现，但 ${duplicates.join(', ')} 又导出了一份`);
  }
  if (unused.length) {
    console.error(
      `多余导出判据失败：${unused.length} 个。`
      + '去掉 `export`（本文件内的使用不受影响）；确实要给外部用的，请先有调用方。',
    );
  }
  if (duplicated.length) {
    console.error(
      `重复导出判据失败：${duplicated.length} 个。`
      + '删掉非 utils 那一份并迁移它的调用方；同一个能力只留一处实现。',
    );
  }
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
