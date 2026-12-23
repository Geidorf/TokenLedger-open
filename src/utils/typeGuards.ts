// 通用运行时类型守卫。
//
// `isRecord` 此前有 5 份相同实现：契约子模块共享的 `contracts/internal.ts` 一份，
// 另有 `priceTableStatus.ts`、`hooks/usePriceEditor.ts`、`hooks/useUsageDetails.ts`、
// `components/settings/PriceMigrationNotice.tsx` 各写一份。语义完全相同（非 null 对象且非数组），
// 但任何一处被改成「也接受数组」都会让 JSON 解析悄悄改变行为。因此只留这一处。

/** 非 null 的普通对象（数组不算）。用于解析后端 JSON 前的形状判断。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
