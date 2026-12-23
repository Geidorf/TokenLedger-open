// 工作流 `run:` 的写法门禁：禁止「裸多行值」。
//
// 起因：`.github/workflows/ci.yml` 里一个步骤写成了
//
//     - name: Verify release readiness rule
//       run: npm run test:release-readiness
//         npm run typecheck
//         npm run lint
//         ...
//
// YAML 把后面 8 行当成**同一个普通标量**折叠进 `run`，于是那 8 条门禁
// （typecheck / lint / test:frontend / test:unit / 发布清单 / 发布安全 / 前端构建 / 包体预算）
// 从来没有作为命令执行过——它们只是被当作参数传给了 `npm run test:release-readiness`。
// 步骤名称、CI 日志、以及「全绿」的结论全都在说谎，而这类错误**不会让 YAML 解析失败**。
//
// 规则只有一条：`run:` 的值要么是一行，要么是 `|`/`>` 块标量。
// 裸多行值一律报错——想写多条命令就用块标量，想分步就拆成多个 step。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 写着 `run:` 的两处：工作流，和它们共用的自定义 action。 */
export const RUN_DIRECTORIES = ['.github/workflows', '.github/actions'];

const BLOCK_SCALAR = /^[|>][+-]?[0-9]*$/;

function indentOf(line) {
  return line.length - line.trimStart().length;
}

/**
 * 找出所有「`run:` 是裸多行值」的位置。
 *
 * @param {string} text 工作流文件内容
 * @returns {{line: number, folded: string[]}[]} 1 起始的行号与折叠进去的行
 */
export function findFoldedRuns(text) {
  const lines = String(text ?? '').split(/\r?\n/u);
  const found = [];
  for (let index = 0; index < lines.length; index += 1) {
    // `- run: cmd`（run 是列表项的第一个键）也要认：此时列的基准是 `run` 本身。
    const match = /^(\s*)(-\s+)?run:[ \t]*(.*)$/u.exec(lines[index]);
    if (!match) continue;
    const keyIndent = match[1].length + (match[2] ? match[2].length : 0);
    const value = match[3].trimEnd();
    if (BLOCK_SCALAR.test(value)) continue;
    // 空值后面跟的是嵌套映射（`run:` 下一层写 `shell:` 之类），不是折叠；
    // 空 run 本身会被 GitHub 直接拒绝，不需要这里兜。
    if (!value) continue;
    const folded = [];
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      const next = lines[cursor];
      if (!next.trim()) break;
      if (indentOf(next) <= keyIndent) break;
      if (next.trimStart().startsWith('#')) break;
      folded.push(next.trim());
    }
    if (folded.length) found.push({ line: index + 1, folded });
  }
  return found;
}

/**
 * 检查一个目录下（含子目录）全部 `.yml`/`.yaml`。
 *
 * @param {string} directory 工作流目录或自定义 action 目录
 * @returns {{file: string, line: number, folded: string[]}[]}
 */
export function checkWorkflowRuns(directory) {
  if (!fs.existsSync(directory)) return [];
  const problems = [];
  for (const name of fs.readdirSync(directory, { recursive: true, encoding: 'utf8' }).sort()) {
    if (!/\.ya?ml$/u.test(name)) continue;
    const file = path.join(directory, name);
    for (const hit of findFoldedRuns(fs.readFileSync(file, 'utf8'))) {
      problems.push({ file, ...hit });
    }
  }
  return problems;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const problems = RUN_DIRECTORIES.flatMap((directory) => checkWorkflowRuns(path.join(root, directory)));
  if (!problems.length) {
    console.log('工作流 run 写法门禁通过：没有裸多行 run 值。');
    return 0;
  }
  for (const problem of problems) {
    const relative = path.relative(root, problem.file).replaceAll('\\', '/');
    console.error(`${relative}:${problem.line}: run 是裸多行值，YAML 会把后面这些行折叠进同一个命令：`);
    for (const line of problem.folded) console.error(`    ${line}`);
    console.error('  改成 `run: |` 块标量，或拆成多个 step。');
  }
  console.error(`工作流 run 写法门禁失败：${problems.length} 处。`);
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
