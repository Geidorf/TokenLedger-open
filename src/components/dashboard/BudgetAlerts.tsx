import { useBudgetSettings, useBudgetStatus } from '../../hooks/useBudget';
import { budgetAlerts, budgetReading, budgetRuleTitle } from '../../utils/budgetDisplay';
import { Disclosure, DisclosureList } from '../Disclosure';
import { t, useLang } from '../../i18n';
import '../../styles/budget.css';

/** 最多列几条；其余写数量，去设置里看全。 */
const SHOWN = 3;

interface BudgetAlertsProps {
  scope: 'local' | 'cloud';
  /** 预算卡片已经在概览上：这一条收起来，也不再读数。 */
  covered?: boolean;
  onOpenSettings?: () => void;
}

/** 概览没放预算卡片时，接近或超出的预算各占一行；都没到就什么也不画。 */
export function BudgetAlerts({ scope, covered = false, onOpenSettings }: BudgetAlertsProps) {
  useLang();
  const { settings } = useBudgetSettings();
  const { report } = useBudgetStatus(settings, covered);
  const alerts = budgetAlerts(settings, report);
  const hidden = alerts.length - SHOWN;
  return (
    <Disclosure open={!covered && alerts.length > 0}>
      {() => (
        <section className="panel budget-alerts" aria-label={t('budget.alerts.aria')}>
          <div className="budget-alerts-rows">
            <DisclosureList items={alerts.slice(0, SHOWN)} idOf={({ rule }) => rule.id}>
              {({ rule, status }) => (
                <div className="budget-alerts-row" data-level={status.level}>
                  <strong className="budget-alerts-level">{t(`budget.level.${status.level}`)}</strong>
                  <span className="budget-alerts-title">
                    {scope === 'cloud' ? `${t('budget.overview.cloudSource')} · ` : ''}{budgetRuleTitle(rule)}
                  </span>
                  <span className="budget-alerts-reading">{budgetReading(rule, status)}</span>
                </div>
              )}
            </DisclosureList>
          </div>
          {onOpenSettings && (
            <button type="button" className="ghost-inline" onClick={onOpenSettings}>
              {hidden > 0 ? t('budget.alerts.more', { count: hidden }) : t('budget.overview.openSettings')}
            </button>
          )}
        </section>
      )}
    </Disclosure>
  );
}
