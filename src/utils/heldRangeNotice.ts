import { t } from '../i18n';
/**
 * 保留旧画面时页头标题下的那一行（T10.181 R-46，GLB-01）：正在加载哪一段，下方仍是哪一段。
 *
 * 从 `DashboardTab.tsx` 移出：它被明细页（`BehaviorAnalysisView`）跨页 import，
 * 而组件文件之间的 import 会把两个页面的模块图连起来。这里只做字符串拼装，没有 React。
 *
 * 措辞走词表（`heldRange.notice`），本模块只固定「拼装规则只有一份」。
 */
export function heldRangeNoticeCopy(loadingLabel: string, shownLabel: string): string {
  return t('heldRange.notice', { loading: loadingLabel, shown: shownLabel });
}
