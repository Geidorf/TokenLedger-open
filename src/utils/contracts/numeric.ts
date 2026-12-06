// 数值判定的共用谓词。
//
// `finite` 与 `finiteNumber` 此前各在两个文件里逐字定义一份：
// `finite` 在 `utils/periodReport.ts` 与 `utils/shareSummary.ts`（各 6 / 8 处调用），
// `finiteNumber` 在 `utils/contracts/budget.ts` 与 `utils/projectDimension.ts`（各 2 / 9 处调用）。
// 四个文件里两份拷贝不会同时漂开，但「加一个判定（比如拒绝 NaN 之外的 Infinity）」要改两处，
// 漏改一处只表现为「某个面板把 Infinity 显示成数字」。
//
// 为什么在 `utils/contracts/` 而不是 `src/types.ts`：`budget.ts` 与 `types.ts` 都在这里，
// 而 `src/types.ts` 属 contract 层、**禁止依赖 utils**（`FORBIDDEN_EDGES.contract` 含 `utils`），
// 放进来 `types.ts` 就用不了。目录名 `contracts` 不代表分层——`layerOf()` 按 `src/` 下的
// 第一段判层，`src/utils/contracts/*` 一律是 **utils 层**（同目录的 `quota.ts` 依赖
// `../typeGuards`、`statsQuery.ts` 依赖 `../localDate`，也印证了这一点）。

/** 是不是一个有限数值（类型守卫）。 */
export function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 有限数值则原样返回，否则 null（区别于 `Number(x)` 的 NaN）。 */
export function finiteNumber(value: unknown): number | null {
  return finite(value) ? value : null;
}
