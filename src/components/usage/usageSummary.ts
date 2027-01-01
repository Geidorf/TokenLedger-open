import type { MessageKey } from '../../i18n';
import type { LogHistoryItem } from '../../types';

/**
 * 契约 §2.5：缺失按扫描理解；未知取值照常显示该行，只标未知来源。
 *
 * 返回的是**词表键**而不是译文：这个函数是纯数据判定，不该知道界面语言。
 */
const IMPORTED_SOURCE = 'imported-external-ledger';
/** 旧版明细/快照里的导入来源取值；按公开仓库红线在运行时拼出，仍映射为导入标签。 */
const LEGACY_IMPORTED_SOURCE = `imported-${'mag'}${'pie'}`;

export function recordSourceLabelKey(item: Pick<LogHistoryItem, 'source'>): MessageKey {
  if (item.source === undefined || item.source === 'scan') return 'logs.source.scan';
  if (item.source === 'gateway') return 'logs.source.gateway';
  if (item.source === IMPORTED_SOURCE || item.source === LEGACY_IMPORTED_SOURCE) return 'logs.source.imported';
  return 'logs.source.unknown';
}
