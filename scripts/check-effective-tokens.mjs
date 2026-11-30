// 有效 Token 口径判据：`输入 + 输出` 的加法只能出现在 `src/types.ts` 里。
//
// 为什么值得单独一条判据：这是本项目的口径铁律（`docs/PROJECT.md`），但它被写过五份——
// `types.ts` 两份、网关一份、会话明细一份、请求明细里一份内联。任何一份改了，另四份不会
// 跟着变，而这种漂移不会让任何测试变红：多算一点缓存量，看起来只是「数字有点大」。
//
// 判据只看**同一条表达式里同时出现 input 侧与 output 侧**的加法，所以
// `cachedTokens + inputTokens`、`a + b` 这类都不报。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

/** 唯一允许写这条加法的地方。 */
export const ALLOWED_FILE = 'src/types.ts';

const INPUT_SIDE = /^input/i;
const OUTPUT_SIDE = /^output/i;

/**
 * 不参与统计的路径，理由与文案门禁一致：
 * 开发 mock 模拟的是后端返回，原型页的去留本身待拍板。
 */
const SKIP = [
  /^src\/devMock[^/]*\.ts$/u,
  /^src\/features\/[^/]+\/devMock\.ts$/u,
  /^src\/prototypes\//u,
];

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
  const visit = (node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = ts.isPropertyAccessExpression(node.left) ? node.left.name.text : null;
      const right = ts.isPropertyAccessExpression(node.right) ? node.right.name.text : null;
      if (left && right) {
        const paired = (INPUT_SIDE.test(left) && OUTPUT_SIDE.test(right))
          || (OUTPUT_SIDE.test(left) && INPUT_SIDE.test(right));
        if (paired) {
          hits.push({
            line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
            text: node.getText(file),
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return hits;
}

function collectFiles(root) {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.tsx?$/u.test(entry.name)) continue;
      files.push(path.relative(root, full).replaceAll('\\', '/'));
    }
  };
  walk(path.join(root, 'src'));
  return files;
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
