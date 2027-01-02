import type { QuotaProviderEnvelope, QuotaSyncStatus } from '../../types';
import { useDashboardDisplayPreferences } from '../../hooks/useDashboardDisplayPreferences';
import { useQuotaAlertSettings } from '../../hooks/useQuota';
import { DisclosureNote } from '../Disclosure';
import { QuotaPanel } from '../QuotaPanel';
import { Switch } from '../Switch';
import { t } from '../../i18n';

export interface UsageAllowancesViewProps {
  providers: QuotaProviderEnvelope[];
  loading: boolean;
  error: string;
  quotaSyncStatus: QuotaSyncStatus;
  onRefresh: () => void;
  onSyncNow: () => void;
  onOpenSettings: () => void;
  onNotify: (message: string) => void;
}

/** 设置 › 订阅额度里的同一个开关；档位去设置里改。 */
function QuotaAlertRow() {
  const { settings, loaded, saving, error, save } = useQuotaAlertSettings();
  return (
    <div className="quota-alert-row">
      <div>
        <strong>{t('qs.alerts.toggle')}</strong>
        <span>{t('quota.alerts.hint', { levels: settings.thresholds.map((threshold) => `${threshold}%`).join(' / ') })}</span>
        <DisclosureNote role="alert">{error}</DisclosureNote>
      </div>
      <Switch aria-label={t('qs.alerts.toggle')} checked={settings.enabled} ready={loaded} saving={saving} disabled={!loaded || saving}
        onChange={(enabled) => void save({ ...settings, enabled })} />
    </div>
  );
}

/**
 * 用量 · 额度：订阅额度的完整详情（窗口、重置时间与 Pace）。概览只留额度要点，点开来到这里。
 * 来源顺序与隐藏沿用概览「调整显示」里的设置，两处看到的是同一组来源。
 */
export function UsageAllowancesView(props: UsageAllowancesViewProps) {
  const { preferences } = useDashboardDisplayPreferences();
  return (
    <div className="content-stack usage-allowances">
      <QuotaPanel
        {...props}
        sourceOrder={preferences.quotaSourceOrder}
        hiddenSourceIds={preferences.hiddenQuotaSourceIds}
        footer={<QuotaAlertRow />}
      />
    </div>
  );
}
