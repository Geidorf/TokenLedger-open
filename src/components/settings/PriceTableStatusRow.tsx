import { useCallback, useEffect, useState } from 'react';
import { CloudDownload, RefreshCw } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import type { PriceTableStatus } from '../../types';
import {
  describePriceTableCheck,
  describePriceTableSource,
  parsePriceTableStatus,
  readPriceTableStatus,
} from '../../utils/priceTableStatus';
import { SettingsRow, SettingsToggleRow } from './SettingsPrimitives';
import { t } from '../../i18n';
import { useNativeEvents } from '../../hooks/useNativeEvents';
import { ActionLabel } from '../ActionLabel';

/**
 * 设置 → 模型价格：默认价格表的出处（内置或在线更新）、修订与核验日期，以及每日在线
 * 更新的开关与「检查更新」。读取失败时整块不显示，不影响下面的价格编辑。
 * 检查到新表时后端发 `prices-updated`：编辑器没有未保存修改就重新读取，有就提示，
 * 不在这里替换编辑框内容。
 */
export function PriceTableStatusRow({ refreshKey = '' }: {
  /** 编辑器载入、保存或恢复默认后会变：出处与覆盖数随之重读。 */
  refreshKey?: string;
}) {
  /** `undefined` 是还没读到，`null` 是读取失败。 */
  const [status, setStatus] = useState<PriceTableStatus | null>();
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [updates, setUpdates] = useState(0);

  useEffect(() => {
    let active = true;
    void readPriceTableStatus().then((value) => { if (active) setStatus(value); });
    return () => { active = false; };
  }, [refreshKey, updates]);

  // 后台定时更新换了表时，编辑框有未保存修改就不会重载，所以这里自己听事件更新出处。
  useNativeEvents(async () => {
    const { listen } = await import('@tauri-apps/api/event');
    return listen('prices-updated', () => setUpdates((n) => n + 1));
  }, []);

  const check = useCallback(async () => {
    setChecking(true);
    try {
      const next = parsePriceTableStatus(await invoke<unknown>('check_price_table_update'));
      if (next) setStatus(next);
    } catch {
      // 状态保持不变；失败原因由下一次读取的 lastError 给出。
    } finally {
      setChecking(false);
    }
  }, []);

  const toggle = useCallback(async (enabled: boolean) => {
    setSaving(true);
    try {
      const next = parsePriceTableStatus(await invoke<unknown>('set_price_table_auto_update', { enabled }));
      if (next) setStatus(next);
    } catch {
      // 保持原值。
    } finally {
      setSaving(false);
    }
  }, []);

  if (status === null) return null;
  // 先占好这两行，读到后只把内容填进去，下面的编辑器不会被推开。
  if (!status) {
    return (
      <>
        <SettingsRow label={t('priceTable.source')} hint={'\u00a0'} icon={CloudDownload}><span /></SettingsRow>
        <SettingsRow label={t('priceTable.autoUpdateLabel')} hint={t('priceTable.autoUpdateHint', { status: '' })} icon={RefreshCw}><span /></SettingsRow>
      </>
    );
  }
  return (
    <>
      <SettingsRow label={t('priceTable.source')} hint={describePriceTableSource(status)} icon={CloudDownload}>
        <button
          className="secondary-inline"
          type="button"
          onClick={() => void check()}
          disabled={checking}
          aria-busy={checking || undefined}
          title={describePriceTableCheck(status)}
        >
          <ActionLabel icon={RefreshCw} now={checking && { text: t('priceTable.checking') }}>{t('priceTable.checkUpdate')}</ActionLabel>
        </button>
      </SettingsRow>
      <SettingsToggleRow
        label={t('priceTable.autoUpdateLabel')}
        hint={t('priceTable.autoUpdateHint', { status: describePriceTableCheck(status) })}
        icon={RefreshCw}
        checked={status.autoUpdate}
        busy={saving}
        onChange={(enabled) => void toggle(enabled)}
      />
    </>
  );
}
