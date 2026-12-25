// 「模块公开面」门禁，四条规则：
//   1. 导出的函数/常量必须有产品代码 import（否则是多余的公开面）；只有测试在用的见 TEST_ONLY_EXPORTS；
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
// **扫描必须包含 `tests/` 与 `e2e/`**：本文件里用着、又为测试导出的名字，要靠它们才算有外部调用方。
//
// 只检查值（函数、常量、类、枚举、转手的导出），不检查类型/接口：类型未被外部引用无害，去掉 `export`
// 反而让 props 更难被测试或调用方引用。
//
// 导入一律解析到具体文件、按 TypeScript 语法树核对绑定，不按文件名或单词搜索：同名文件、同名局部变量、
// 注释里提到的名字都不算调用方。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { collectFiles } from './collect-files.mjs';

/**
 * 收集参与统计的源码文件（相对 root 的 posix 路径）。
 *
 * @param {string} root 仓库根
 */
function collectSources(root) {
  const inDirectory = (directory, filter) => collectFiles(path.join(root, directory), {
    accept: (name) => filter.test(name), relative: true, relativeBase: root,
  }).map((file) => file.split(path.sep).join('/'));
  return [
    ...inDirectory('src', /\.(ts|tsx)$/u),
    ...inDirectory('tests', /\.(ts|mts|mjs)$/u),
    ...inDirectory('e2e', /\.(ts|mts|mjs)$/u),
  ].sort();
}

/** 把相对导入落到具体文件；包名、样式与找不到的路径返回 undefined。 */
function resolveImport(importer, specifier, sources) {
  if (!specifier.startsWith('.')) return undefined;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier));
  return ['', '.ts', '.tsx', '.mts', '.mjs', '/index.ts', '/index.tsx'].map((suffix) => base + suffix)
    .find((file) => Object.hasOwn(sources, file));
}

/** 命名空间对象（`import * as ns`、`const ns = await import(…)`）上被读到的成员；整个对象被传走时返回 `['*']`。 */
function membersRead(source, binding) {
  const names = [];
  const visit = (node) => {
    if (ts.isIdentifier(node) && node.text === binding.text && node !== binding) {
      const { parent } = node;
      const isMemberName = (ts.isPropertyAccessExpression(parent) && parent.name === node)
        || (ts.isPropertyAssignment(parent) && parent.name === node);
      if (!isMemberName) {
        const readsMember = (ts.isPropertyAccessExpression(parent) && parent.expression === node)
          || (ts.isQualifiedName(parent) && parent.left === node);
        names.push(readsMember ? (parent.name ?? parent.right).text : '*');
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

const patternNames = (pattern) => pattern.elements
  .map((element) => (element.dotDotDotToken ? '*' : (element.propertyName ?? element.name).text));

/** 动态导入取走了哪些导出：整块交给 `lazy()` 等于用默认导出，认不出的写法按全部用到算。 */
function dynamicImportNames(call) {
  let node = call;
  while (ts.isAwaitExpression(node.parent) || ts.isParenthesizedExpression(node.parent)) node = node.parent;
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
    if (parent.name.text !== 'then' || node !== call) return [parent.name.text];
    const callback = ts.isCallExpression(parent.parent) ? parent.parent.arguments[0] : undefined;
    const parameter = callback && ts.isFunctionLike(callback) ? callback.parameters[0]?.name : undefined;
    if (!parameter) return callback && ts.isFunctionLike(callback) ? [] : ['*'];
    return ts.isObjectBindingPattern(parameter) ? patternNames(parameter) : membersRead(callback, parameter);
  }
  if (ts.isVariableDeclaration(parent)) {
    if (ts.isObjectBindingPattern(parent.name)) return patternNames(parent.name);
    let scope = parent.parent;
    while (!ts.isBlock(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
    return membersRead(scope, parent.name);
  }
  if (ts.isArrowFunction(parent) && ts.isCallExpression(parent.parent) && /(?:^|\.)lazy$/u.test(parent.parent.expression.getText())) return ['default'];
  return ts.isExpressionStatement(parent) ? [] : ['*'];
}

/**
 * 一个文件的导入与导出，全部落到具体文件与绑定名。
 *
 * - `exports`：自己声明的值导出（类型与接口不算）；
 * - `forwards`：转手的导出，对外名 → 来源文件与原名；`stars` 是 `export *` 的来源；
 * - `uses`：直接用到的「来源文件 + 导出名」，`*` 表示全部。
 */
function readModule(file, sources) {
  const source = ts.createSourceFile(file, sources[file], ts.ScriptTarget.Latest, true);
  const target = (specifier) => (specifier && ts.isStringLiteralLike(specifier) ? resolveImport(file, specifier.text, sources) : undefined);
  const module = { source, exports: [], forwards: new Map(), stars: [], uses: [] };
  const imported = new Map();
  const exportNames = (name) => {
    if (ts.isIdentifier(name)) module.exports.push(name.text);
    else for (const element of name.elements) if (!ts.isOmittedExpression(element)) exportNames(element.name);
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const from = target(node.moduleSpecifier);
      const { name, namedBindings } = node.importClause ?? {};
      if (!from) return;
      if (name) imported.set(name.text, { file: from, name: 'default' });
      if (namedBindings && ts.isNamespaceImport(namedBindings)) {
        for (const member of membersRead(source, namedBindings.name)) module.uses.push({ file: from, name: member });
      } else for (const item of namedBindings?.elements ?? []) imported.set(item.name.text, { file: from, name: (item.propertyName ?? item.name).text });
      return;
    }
    if (ts.isExportDeclaration(node)) {
      const from = target(node.moduleSpecifier);
      if (node.moduleSpecifier && !from) return;
      if (!node.exportClause) { module.stars.push(from); return; }
      if (ts.isNamespaceExport(node.exportClause)) { module.uses.push({ file: from, name: '*' }); return; }
      for (const item of node.exportClause.elements) {
        const local = (item.propertyName ?? item.name).text;
        const origin = from ? { file: from, name: local } : imported.get(local);
        const typeOnly = node.isTypeOnly || item.isTypeOnly;
        if (origin) module.forwards.set(item.name.text, { ...origin, typeOnly });
        else if (!typeOnly) module.exports.push(item.name.text);
      }
      return;
    }
    if (ts.isExportAssignment(node)) { module.exports.push('default'); }
    const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : [];
    if (modifiers.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) {
      if (modifiers.some(({ kind }) => kind === ts.SyntaxKind.DefaultKeyword)) module.exports.push('default');
      else if (ts.isVariableStatement(node)) for (const { name } of node.declarationList.declarations) exportNames(name);
      else if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) exportNames(node.name);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const from = target(node.arguments[0]);
      if (from) for (const name of dynamicImportNames(node)) module.uses.push({ file: from, name });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  // 导入之后只是再导出的，算转手，由转手方的引用者决定有没有人用。
  const forwarded = new Set([...module.forwards.values()].map((item) => `${item.file}\0${item.name}`));
  for (const item of imported.values()) if (!forwarded.has(`${item.file}\0${item.name}`)) module.uses.push(item);
  return module;
}

const readModules = (sources) => new Map(Object.keys(sources).map((file) => [file, readModule(file, sources)]));

/** 从 `importers` 出发，沿着转手的导出一路找到真正的声明；返回被用到的「文件\0名字」。 */
function usedBindings(modules, importers) {
  const used = new Set();
  const queue = importers.flatMap((file) => modules.get(file).uses.filter((use) => use.file !== file));
  while (queue.length > 0) {
    const { file, name } = queue.pop();
    const key = `${file}\0${name}`;
    if (used.has(key)) continue;
    used.add(key);
    const module = modules.get(file);
    if (name === '*') {
      for (const own of [...module.exports, ...module.forwards.keys()]) queue.push({ file, name: own });
      for (const star of module.stars) queue.push({ file: star, name });
    } else if (module.forwards.has(name)) queue.push(module.forwards.get(name));
    else if (!module.exports.includes(name)) for (const star of module.stars) queue.push({ file: star, name });
  }
  return used;
}

/** 测试代码：`*.test.*`、`tests/`、`e2e/`。 */
const isTestCode = (file) => /\.test\.|^(?:tests|e2e)\//u.test(file);

/** 本文件里除声明之外还提到过这个名字。 */
function mentionedHere(source, name) {
  let count = 0;
  const visit = (node) => {
    if (ts.isIdentifier(node) && node.text === name) count += 1;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return count > 1;
}

/** 只有测试在用、但确实要留的导出。产品用上了、或导出没了，就从这里删掉。 */
export const TEST_ONLY_EXPORTS = [
  { file: 'src/components/anchoredPopover.ts', name: 'focusablesWithin', reason: '转手 utils/focusTrap 的同名函数；测试改成直接引那边后删掉这处转手' },
  { file: 'src/components/brand/brandIcons.ts', name: 'availableBrandIconIds', reason: '产品按名字取图标，只有「登记的图标与资产文件逐个对应」这条检查要列出全部' },
  { file: 'src/hooks/useUpdateCheck.ts', name: 'resetUpdateCheckForTest', reason: '顶栏提示与设置行共用一份模块级状态；产品里它只增不清，用例之间要清空才互不影响' },
];

/**
 * 找出没有外部调用方的导出值（函数、常量、类、枚举与转手的导出）。
 *
 * 产品代码（含本文件的其他地方）都没用到、只有测试在引用的也算没人用（`testOnly: true`）：
 * 产品不再调用的函数会被自己的测试一直养着。本文件里还用着、为测试才导出的不报。
 *
 * @param {Record<string, string>} sources 相对路径 → 文本
 * @returns {{file: string, name: string, testOnly?: true}[]}
 */
export function findUnusedExports(sources, modules = readModules(sources)) {
  const files = [...modules.keys()];
  const used = usedBindings(modules, files);
  const usedByProduct = usedBindings(modules, files.filter((file) => !isTestCode(file)));
  return files.filter((file) => file.startsWith('src/') && !isTestCode(file)).flatMap((file) => {
    const { source, exports, forwards } = modules.get(file);
    const forwardedValues = [...forwards].filter(([, { typeOnly, file: from, name }]) => !typeOnly && modules.get(from).exports.includes(name));
    return [...exports, ...forwardedValues.map(([name]) => name)].flatMap((name) => {
      const key = `${file}\0${name}`;
      if (name === 'default' || usedByProduct.has(key)) return [];
      if (!used.has(key)) return [{ file, name }];
      return mentionedHere(source, name) ? [] : [{ file, name, testOnly: true }];
    });
  });
}

/** 按 `TEST_ONLY_EXPORTS` 放行，并报出名单里已经不成立的条目。 */
export function applyTestOnlyList(unused, allowed = TEST_ONLY_EXPORTS) {
  const same = (left) => (right) => left.file === right.file && left.name === right.name;
  return {
    unused: unused.filter((item) => !(item.testOnly && allowed.some(same(item)))),
    stale: allowed.filter((item) => !unused.some((found) => found.testOnly && same(item)(found))),
  };
}

/**
 * 找出没人用的默认导出。同一个组件既能具名导入又能默认导入，就是两种写法指向同一件事。
 *
 * @param {Record<string, string>} sources 相对路径 → 文本
 * @returns {string[]}
 */
export function findUnusedDefaultExports(sources, modules = readModules(sources)) {
  const used = usedBindings(modules, [...modules.keys()]);
  return [...modules].filter(([file, module]) => file.startsWith('src/') && !isTestCode(file)
    && module.exports.includes('default') && !used.has(`${file}\0default`)).map(([file]) => file);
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
  const modules = readModules(sources);
  const { unused, stale } = applyTestOnlyList(findUnusedExports(sources, modules));
  const unusedDefaults = findUnusedDefaultExports(sources, modules);
  const duplicated = findDuplicatedUtilExports(sources);
  const stylesheets = Object.fromEntries(['src/index.css', ...fs.readdirSync(path.join(root, 'src/styles')).map((name) => `src/styles/${name}`)]
    .filter((file) => file.endsWith('.css'))
    .map((file) => [file, fs.readFileSync(path.join(root, file), 'utf8')]));
  const unusedClasses = findUnusedClasses(stylesheets, sources);
  if (!unused.length && !stale.length && !unusedDefaults.length && !unusedClasses.length && !duplicated.length) {
    console.log('模块公开面判据通过：每个导出的函数/常量都有外部调用方，默认导出只用于整块加载，utils 的导出名没有第二份实现，样式类都有组件在用。');
    return 0;
  }
  for (const { file, name, testOnly } of unused) {
    console.error(testOnly
      ? `${file}: 导出的 ${name} 只有测试在用；连同它的测试一起删掉，或改为通过产品真正调用的函数来测。非留不可才写进 TEST_ONLY_EXPORTS`
      : `${file}: 导出的 ${name} 没有外部调用方；去掉 \`export\`（本文件内的使用不受影响），没人用就整个删掉`);
  }
  for (const { file, name } of stale) {
    console.error(`${file}: ${name} 已经不是「只有测试在用」，从 TEST_ONLY_EXPORTS 里删掉`);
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
    console.error(`多余导出判据失败：${unused.length} 个。`);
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
