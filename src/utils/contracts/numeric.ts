// 数值判定的共用谓词。
//
// `finite` 与 `finiteNumber` 此前各在两个文件里逐字定义一份：
// `finite` 在 `utils/periodReport.ts` 与 `utils/shareSummary.ts`（各 6 / 8 处调用），
// `finiteNumber` 在 `utils/contracts/budget.ts` 与 `utils/projectDimension.ts`（各 2 / 9 处调用）。
// 四个文件里两份拷贝不会同时漂开，但「加一个判定（比如拒绝 NaN 之外的 Infinity）」要改两处，
// 漏改一处只表现为「某个面板把 Infinity 显示成数字」。
//
// 放在 contracts 层而不是 utils：`budget.ts` 属 contracts，**禁止依赖 utils**
// （`FORBIDDEN_EDGES.contract` 含 `utils`），而 `utils → contracts` 是允许的（已有 5 处先例）。

/** 是不是一个有限数值（类型守卫）。 */
export function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 有限数值则原样返回，否则 null（区别于 `Number(x)` 的 NaN）。 */
export function finiteNumber(value: unknown): number | null {
  return finite(value) ? value : null;
}
