// 额度来源状态卡的外壳：状态头（标签 + 数据观测时间）与说明段（句子 + ⓘ 详情提示）。
//
// 「来源类」（`QuotaSourceStatus`）与「余额类」（`QuotaBalanceCard` 里的 `BalanceSourceStatus`）
// 此前各写一遍**完全相同**的 DOM 与 class（`quota-source-status` / `-head` / `-message` /
// `-info` / `quota-source-asof`），只差色调表、说明段里的动作与下方内容。改一处样式或
// 无障碍文案要同时改两处，而两处都不会报错——这里收成一份，两张卡各自只提供自己的差异部分。
//
// 色调不在这里映射：两套状态枚举（`QuotaSourceCardState` / `BalanceCardState`）各有各的
// 语义，调用方传 `tone` 进来，这里不替它们合并。

import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { t } from '../../i18n';
import { formatSourceAsOf } from '../../utils/quotaSourceView';
import { Disclosure } from '../Disclosure';

export type QuotaSourceTone = 'pending' | 'waiting' | 'ready' | 'blocked';

export function QuotaSourceStatusShell({
  state,
  tone,
  label,
  asOf,
  sentence,
  detail,
  name,
  actions,
  children,
}: {
  state: string;
  tone: QuotaSourceTone;
  label: string;
  asOf?: string;
  sentence: string;
  detail?: string;
  /** ⓘ 的无障碍文案要带上来源名。 */
  name: string;
  /** 说明段里、句子之后的动作：安装入口、读取按钮。 */
  actions?: ReactNode;
  /** 说明段之后的内容：额度窗口或余额列表。没有时为假值，读到了再展开。 */
  children?: ReactNode;
}) {
  return (
    <div className="quota-source-status" data-state={state}>
      <div className="quota-source-status-head">
        <span className={`settings-value quota-setup-stage quota-setup-stage-${tone}`} role="status">
          {label}
        </span>
        {asOf && <span className="quota-source-asof">{t('qs.asOf', { time: formatSourceAsOf(asOf) })}</span>}
      </div>
      <div className="quota-source-message">
        <p>
          {sentence}
          {detail && (
            <span className="quota-source-info" role="note" tabIndex={0} title={detail} aria-label={t('qs.detailAria', { name, detail })}>
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          )}
        </p>
        {actions}
      </div>
      <Disclosure open={Boolean(children)}>{children}</Disclosure>
    </div>
  );
}
