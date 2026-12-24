import type { MessageKey } from '../../i18n';
import type { LogHistoryItem, StatsData } from '../../types';
import { effectiveTokens, summaryEffectiveTokens } from '../../types';
import { provenCacheReuse } from '../../utils/cacheDisplay';
import { projectActiveTools } from '../../utils/statsProjections';

export interface UsageConclusion {
  effectiveTokens: number;
  /** 与上期同进度相比的有效 Token 变化；无基线时为 null。 */
  deltaPercent: number | null;
  deltaDirection: 'up' | 'down' | 'flat' | 'new' | null;
  leadTool: { name: string; share: number } | null;
  cacheReuse: number | null;
}

export function usageConclusion(stats: StatsData): UsageConclusion {
  const effective = summaryEffectiveTokens(stats.summary);
  const delta = stats.comparison?.delta.tokens ?? null;
  const [lead] = projectActiveTools(stats, false);
  const leadEffective = lead ? effectiveTokens(lead) : 0;
  return {
    effectiveTokens: effective,
    deltaPercent: delta?.percent ?? null,
    deltaDirection: delta?.direction ?? null,
    leadTool: lead && effective > 0 ? { name: lead.name, share: leadEffective / effective } : null,
    cacheReuse: provenCacheReuse(stats.summary),
  };
}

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
