// 「云端上期是零基线，不能当成『基线为 0』」的判定。
//
// 单独成文件不是为了拆细，而是为了一条**导入图不变量**：
// `utils/reportExport.ts`（HTML 简报 / 导出）与分享海报路径**不得**进入
// `utils/forecast.ts`（预测）与 `utils/quotaPace.ts`（额度速度）——预测与速度是
// 「本次会话里的估算」，不能出现在会离开本机、会被截图或落盘的产物里。
// 这条不变量由 `src/utils/forecast.exclusion.test.ts` 的导入图可达性检查守着。
//
// 该判定原本住在 `components/TrendPanel.tsx`，正因如此 `reportExport` 早年选择
// 「原样复刻一份」而不是 import（那时 import 会把整个图表组件与预测拉进导出路径）。
// 现在它独立成文件：两侧共用同一个实现，导出路径仍然够不到 forecast。

import type { DataScope, UsageComparison } from '../types';

/**
 * 云端上期请求与 Token 都是 0 时，基线算「未验证」而不是「真零」：
 * 显示「新增」会把「没有可信基线」说成「从零开始」。本地 scope 的零基线是真零。
 */
export function isCloudComparisonBaselineUnverified(
  scope: DataScope,
  comparison?: UsageComparison | null,
): boolean {
  return scope === 'cloud'
    && !!comparison
    && comparison.previous.summary.totalRequests === 0
    && comparison.previous.summary.totalTokens === 0;
}
