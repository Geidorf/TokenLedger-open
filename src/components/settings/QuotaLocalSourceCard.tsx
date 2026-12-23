// 一个内置本机来源的设置卡：状态、开关、「高级」里的兜底开关与权限说明。
//
// 三个来源的卡片长得一样，差别都在 `utils/quotaProviders.ts` 的描述里；Claude 特有的一键接入
// 由 `QuotaSection` 从插槽传进来。

import type { ReactNode } from 'react';
import { FlaskConical, Gauge } from 'lucide-react';
import { t } from '../../i18n';
import type { AppSettings, SettingChange } from '../../types';
import { FALLBACK_CLI_NAME } from '../../utils/quotaDisplay';
import type { LocalQuotaProvider, LocalQuotaProviderId } from '../../utils/quotaProviders';
import type { QuotaSourceCardView } from '../../utils/quotaSourceView';
import { QuotaSourceStatus } from './QuotaSourceStatus';
import {
  DisclosurePanel,
  SettingsCard,
  SettingsGroup,
  SettingsToggleRow,
  useFirstEnableSignal,
} from './SettingsPrimitives';

export function QuotaLocalSourceCard({
  provider, view, installed, appSettings, settingsBusy, readBusy, setup, advanced, onRead, onReadingChange, onSettingChange,
}: {
  provider: LocalQuotaProvider;
  view: QuotaSourceCardView;
  /** null 表示检测结果未知，不据此置灰。 */
  installed: boolean | null;
  appSettings: AppSettings;
  settingsBusy: boolean;
  readBusy: boolean;
  /** 开关之后、「高级」之前的来源专属内容。 */
  setup?: ReactNode;
  /** 「高级」里兜底开关之后的来源专属内容。 */
  advanced?: ReactNode;
  onRead: () => void;
  onReadingChange: (providerId: LocalQuotaProviderId, enabled: boolean) => void;
  onSettingChange: SettingChange;
}) {
  const { copy, enabledKey, fallbackCli, manualRead } = provider;
  const cli = { cli: FALLBACK_CLI_NAME };
  const enabled = appSettings[enabledKey];
  const enableSignal = useFirstEnableSignal(enabled);
  // 手动读取依赖的那个开关，打开后要立即读一次，由上层一并处理。
  const change = (key: typeof enabledKey) => (checked: boolean) => (
    key === manualRead?.settingKey ? onReadingChange(provider.id, checked) : onSettingChange(key, checked)
  );
  return (
    <SettingsCard title={provider.name}>
      <QuotaSourceStatus
        name={provider.name}
        view={view}
        installUrl={provider.installUrl}
        read={manualRead && appSettings[manualRead.settingKey] ? {
          label: t(manualRead.labelKey),
          busyLabel: t(manualRead.busyLabelKey),
          busy: readBusy,
          disabled: settingsBusy,
          onRead,
        } : undefined}
      />
      <SettingsGroup>
        <SettingsToggleRow
          label={t(copy.toggle)}
          hint={t(copy.toggleHint)}
          icon={Gauge}
          checked={enabled}
          disabled={settingsBusy || (installed === false && !enabled)}
          busy={settingsBusy}
          onChange={change(enabledKey)}
        />
        {setup}
        {fallbackCli && (
          <DisclosurePanel title={t('qs.advanced')} ariaLabel={t(fallbackCli.panelAriaKey)} decorative>
            <SettingsToggleRow
              label={t(fallbackCli.labelKey, cli)}
              hint={t(fallbackCli.hintKey, cli)}
              icon={FlaskConical}
              checked={appSettings[fallbackCli.settingKey]}
              disabled={settingsBusy || !enabled}
              busy={settingsBusy}
              onChange={change(fallbackCli.settingKey)}
            />
            {advanced}
          </DisclosurePanel>
        )}
        <DisclosurePanel ariaLabel={t(copy.boundaryAria)} openSignal={enableSignal}>
          {copy.boundary.map((key) => <p key={key}>{t(key, cli)}</p>)}
        </DisclosurePanel>
      </SettingsGroup>
    </SettingsCard>
  );
}
