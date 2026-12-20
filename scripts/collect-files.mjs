// 判据脚本共用的目录遍历。
//
// `check-architecture.mjs` 里有 10 处、`check-hardcoded-copy.mjs` 5 处、`check-effective-tokens.mjs` 1 处
// 各自写了一遍「读目录 → 递归 → 按文件名过滤」。差异只在三件事：
//   - 跳过哪些目录（`node_modules` / `target` / 点开头）；
//   - 要不要文件（有些只要目录）；
//   - 返回绝对路径还是相对路径。
//
// 判据脚本本身就是「可执行架构」的一部分：它写错时不会有人发现（门禁会静默少扫文件）。
// 抽成一份之后，「跳过哪些目录」这类决定只有一处，改错会立刻被所有判据同时暴露。

import fs from 'node:fs';
import path from 'node:path';

/**
 * 递归收集目录下的文件。
 *
 * @param {string} root 起始目录（绝对路径）
 * @param {object} [options]
 * @param {(name: string) => boolean} [options.accept] 文件名是否要；默认全要
 * @param {(name: string) => boolean} [options.skipDir] 目录名是否跳过；默认跳过 `node_modules` 与点开头
 * @param {boolean} [options.relative] 返回相对 `root` 的路径（默认返回绝对路径）
 * @param {string} [options.relativeBase] `relative` 时相对谁；默认 `root`（即传入的起始目录）。
 *   **要相对仓库根时必须显式传**：`collectFiles(path.join(repoRoot, 'src'), { relative: true, relativeBase: repoRoot })`
 *   ——否则返回的是 `App.tsx` 而不是 `src/App.tsx`，调用方再拼一次就路径翻倍（`check-effective-tokens` 踩过）。
 * @param {boolean} [options.tolerant] 读不到目录时静默返回（默认 true——判据不该因缺目录而崩）
 * @returns {string[]}
 */
export function collectFiles(root, options = {}) {
  const {
    accept = () => true,
    skipDir = (name) => name === 'node_modules' || name.startsWith('.'),
    relative = false,
    relativeBase = root,
    tolerant = true,
  } = options;
  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      if (tolerant) return;
      throw new Error(`读不到目录：${dir}`);
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipDir(entry.name)) walk(full);
        continue;
      }
      if (!accept(entry.name)) continue;
      out.push(relative ? path.relative(relativeBase, full) : full);
    }
  };
  walk(root);
  return out;
}
