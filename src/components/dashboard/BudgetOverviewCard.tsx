import { useMemo } from 'react';
import { RefreshCw, Settings, Wallet } from 'lucide-react';
import { useAwaited } from '../../hooks/useAwaited';
import { useBudgetSettings, useBudgetStatus } from '../../hooks/useBudget';
import type { BudgetRule, BudgetStatus } from '../../utils/contracts/budget';
import { useT } from '../../i18n';
import { budgetReading, budgetRuleTitle } from '../../utils/budgetDisplay';
import { meterFillTransform } from '../../utils/motion';
import { ActionLabel } from '../ActionLabel';
import { Disclosure } from '../Disclosure';
import '../../styles/budget.css';

interface Reading {
  status: BudgetStatus | undefined;
  percent: number | null;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function readingFor(rule: BudgetRule, status: BudgetStatus | undefined, loaded: boolean): Reading {
  if (!loaded || !status || status.used === null || !finite(status.used)
    || status.used < 0 || !finite(status.percent) || status.percent < 0 || status.limit !== rule.limit) {
    return { status, percent: null };
  }
  return { status, percent: status.percent };
}

/**
 * 概览「预算」卡片：只读展示设置 › 预算提醒里启用的预算，进度与设置页同一口径。
 * 预算按本机统计，云端口径下也读本机，卡片标题上写明。
 */
export function BudgetOverviewCard({ scope, onOpenSettings }: { scope: 'local' | 'cloud'; onOpenSettings?: () => void }) {
  const t = useT();
  const { settings, loaded, loading: settingsLoading, error: settingsError, reload: reloadSettings } = useBudgetSettings();
  const { report, loading, error: statusError, reload: reloadStatus } = useBudgetStatus(settings);
  const statusById = useMemo(() => new Map((report?.statuses ?? []).map(status => [status.ruleId, status])), [report]);
  const rules = settings.rules.filter(rule => rule.enabled);
  const statusUsable = report !== null && !statusError;
  // 第一次读用量时先摆好每条预算，读数后到；重试时已经说明的失败留在原位，读到了才换。
  const reading = loading && !statusError;
  const rulesArrived = useAwaited(settingsLoading);
  const usageArrived = useAwaited(loading);
  const settle = reading ? ' tl-late' : usageArrived ? ' tl-arrive' : '';
  const reread = { text: t('budget.overview.loading') };
  return (
    <section className="panel budget-overview-card" aria-label={t('budget.overview.title')}>
      <div className="panel-header">
        <div className="panel-title">
          <span className="panel-icon" aria-hidden="true"><Wallet className="h-4 w-4" /></span>
          <h2>{t('budget.overview.title')}</h2>
          {scope === 'cloud' && <span className="budget-overview-scope">{t('budget.overview.cloudSource')}</span>}
        </div>
        {onOpenSettings && (
          <button type="button" className="ghost-inline budget-overview-action" onClick={onOpenSettings}>
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />{t('budget.overview.openSettings')}
          </button>
        )}
      </div>
      <p className="budget-overview-source">{t('budget.overview.source')}</p>
      {!loaded ? <p className="budget-overview-empty tl-late" role="status">{t('budget.overview.loading')}</p>
        : settingsError ? <div className="budget-overview-failure" role="alert">
            <span>{settingsError}</span>
            <button type="button" className="ghost-inline budget-overview-action" onClick={reloadSettings} disabled={settingsLoading}>
              <ActionLabel icon={RefreshCw} iconClassName="h-3.5 w-3.5" now={settingsLoading && reread}>{t('budget.overview.retrySettings')}</ActionLabel>
            </button>
          </div>
        : rules.length === 0 ? <p className={rulesArrived ? 'budget-overview-empty tl-arrive' : 'budget-overview-empty'}>{t('budget.overview.empty')}</p>
          : <ul className={rulesArrived ? 'budget-overview-list tl-arrive' : 'budget-overview-list'}>
            {rules.map(rule => {
              const { status, percent } = readingFor(rule, statusById.get(rule.id), statusUsable);
              const available = status !== undefined && percent !== null && status.level !== 'unavailable';
              const capped = percent === null ? 0 : Math.min(100, Math.max(0, percent));
              const title = budgetRuleTitle(rule);
              const unavailable = statusUsable && status?.limit === rule.limit && status.level === 'unavailable';
              const readingText = available ? budgetReading(rule, status, true)
                : reading ? budgetReading(rule, undefined)
                  : unavailable ? budgetReading(rule, status)
                  : status ? t('budget.overview.invalidStatus') : t('budget.overview.missingStatus');
              const levelText = available ? t(`budget.level.${status.level}`)
                : reading ? t('budget.overview.loading') : t('budget.level.unavailable');
              return (
                <li key={rule.id} className="budget-overview-rule" data-level={available ? status.level : 'unavailable'}>
                  <div className="budget-overview-rule-head">
                    <span className="budget-overview-rule-title">{title}</span>
                    <strong className={`budget-overview-level${settle}`}>{levelText}</strong>
                  </div>
                  <span className={`budget-overview-reading${settle}`}>{readingText}</span>
                  {available || reading ? (
                    <div className="budget-meter" {...(available ? {
                      role: 'meter',
                      'aria-label': t('budget.meterAria', { title }),
                      'aria-valuemin': 0,
                      'aria-valuemax': 100,
                      'aria-valuenow': capped,
                      'aria-valuetext': `${readingText} · ${levelText}`,
                    } : { 'aria-hidden': true })}>
                      <span style={{ transform: meterFillTransform(capped) }} />
                    </div>
                  ) : (
                    <div className="budget-overview-unknown" aria-hidden="true" />
                  )}
                </li>
              );
            })}
          </ul>}
      <Disclosure open={loaded && !settingsError && Boolean(statusError) && rules.length > 0} role="alert">
        <div className="budget-overview-failure">
          <span>{t('budget.overview.refreshFailed', { error: statusError })}</span>
          <button type="button" className="ghost-inline budget-overview-action" onClick={reloadStatus} disabled={loading}>
            <ActionLabel icon={RefreshCw} iconClassName="h-3.5 w-3.5" now={loading && reread}>{t('budget.overview.retryStatus')}</ActionLabel>
          </button>
        </div>
      </Disclosure>
    </section>
  );
}
