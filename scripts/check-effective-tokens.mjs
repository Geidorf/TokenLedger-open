// 有效 Token 口径判据：`输入 + 输出` 的加法只能出现在 `src/types.ts` 里。
//
// 为什么值得单独一条判据：这是本项目的口径铁律（`docs/PROJECT.md`），但它被写过五份——
// `types.ts` 两份、网关一份、会话明细一份、请求明细里一份内联。任何一份改了，另四份不会
// 跟着变，而这种漂移不会让任何测试变红：多算一点缓存量，看起来只是「数字有点大」。
//
// 判据把一整条 `a + b + c` 摊平来看：同时出现 input 侧与 output 侧就报，括号、类型断言、
// `?? 0`、单参数的取值函数（`finiteNonNegative(x)`）都先剥掉——套一层壳就躲开判据，等于没有判据。
// 同一条加法里还有缓存量的是「含缓存合计」，另一个口径，不报；`cachedTokens + inputTokens`、
// `a + b` 这类也不报。

import fs from 'node:fs';
import path from 'node:path';
import { collectFiles as collectRelativeFiles } from './collect-files.mjs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** 唯一允许写这条加法的地方。 */
export const ALLOWED_FILE = 'src/types.ts';

const INPUT_SIDE = /^input/i;
const OUTPUT_SIDE = /^output/i;
const CACHE_SIDE = /cache/i;

/**
 * 不参与统计的路径，理由与文案门禁一致：
 * 开发 mock 模拟的是后端返回，原型页的去留本身待拍板。
 */
const SKIP = [
  /^src\/devMock[^/]*\.ts$/u,
  /^src\/features\/[^/]+\/devMock\.ts$/u,
  /^src\/prototypes\//u,
];

const isPlus = (node) => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;

/** 剥掉不改变「加的是哪个字段」的外壳。 */
function unwrap(node) {
  if (
    ts.isParenthesizedExpression(node)
    || ts.isAsExpression(node)
    || ts.isTypeAssertionExpression(node)
    || ts.isNonNullExpression(node)
    || ts.isSatisfiesExpression(node)
  ) return unwrap(node.expression);
  if (
    ts.isBinaryExpression(node)
    && (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  ) return unwrap(node.left);
  if (ts.isCallExpression(node) && node.arguments.length === 1) return unwrap(node.arguments[0]);
  return node;
}

/** 一整条加法里的各项；中间的括号也算同一条。 */
function addends(node) {
  const inner = ts.isParenthesizedExpression(node) ? unwrap(node) : node;
  return isPlus(inner) ? [...addends(inner.left), ...addends(inner.right)] : [unwrap(node)];
}

function fieldName(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return ts.isIdentifier(node) ? node.text : '';
}

/**
 * 找出源码里内联的「输入 + 输出」。
 *
 * @param {string} source 文件文本
 * @param {string} fileName 用于解析（决定 TSX/TS）
 * @returns {{line: number, text: string}[]}
 */
export function inlineEffectiveTokenSums(source, fileName = 'x.tsx') {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits = [];
  const visit = (node, insideSum) => {
    const sum = isPlus(node);
    if (sum && !insideSum) {
      const names = addends(node).map(fieldName);
      const paired = names.some((name) => INPUT_SIDE.test(name)) && names.some((name) => OUTPUT_SIDE.test(name));
      if (paired && !names.some((name) => CACHE_SIDE.test(name))) {
        hits.push({
          line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
          text: node.getText(file),
        });
      }
    }
    // 只有「加法里的加法」（含括号）属于同一条；走进函数参数等别处就重新算。
    const continues = sum || (insideSum && ts.isParenthesizedExpression(node));
    ts.forEachChild(node, (child) => visit(child, continues));
  };
  visit(file, false);
  return hits;
}

function collectFiles(root) {
  return collectRelativeFiles(path.join(root, 'src'), {
    accept: (name) => /\.tsx?$/u.test(name),
    relative: true,
    relativeBase: root,
  });
}

/**
 * 扫整个 `src`，返回违规位置。
 *
 * @param {string} root 仓库根
 */
export function scanInlineEffectiveTokenSums(root) {
  const violations = [];
  for (const relative of collectFiles(root)) {
    if (relative === ALLOWED_FILE || /\.test\.tsx?$/u.test(relative)) continue;
    if (SKIP.some((pattern) => pattern.test(relative))) continue;
    const hits = inlineEffectiveTokenSums(fs.readFileSync(path.join(root, relative), 'utf8'), relative);
    for (const hit of hits) violations.push({ file: relative, ...hit });
  }
  return violations;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const violations = scanInlineEffectiveTokenSums(root);
  if (!violations.length) {
    console.log(`有效 Token 口径判据通过：加法只出现在 ${ALLOWED_FILE}。`);
    return 0;
  }
  for (const { file, line, text } of violations) {
    console.error(`${file}:${line}: ${text}`);
  }
  console.error(
    `有效 Token 口径判据失败：${violations.length} 处内联了「输入 + 输出」。`
    + '请改用 src/types.ts 的 effectiveTokenTotal / effectiveTokens / summaryEffectiveTokens。',
  );
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
