import { useEffect, useId, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { DatabaseBackup, RotateCcw } from 'lucide-react';
import { getLang, useT } from '../i18n';
import { errorText } from '../utils/errorText';
import { formatLocalDateTime, formatNum } from '../utils/format';
import { ledgerLossText, requestBackupRestoreFocus, type DatabaseRepairNotice } from '../utils/ledgerRepair';
import { Disclosure, DisclosureNote } from './Disclosure';
import '../styles/ledger-rebuilt-notice.css';

/**
 * 概览顶部：账本文件坏过并重建后告诉用户找回多少、丢了多少、原文件在哪。
 * 关闭记在后端，同一次重建不再出现；新的重建会再出现。
 */
export function LedgerRebuiltNotice({ onOpenBackup }: { onOpenBackup: () => void }) {
  const t = useT();
  const titleId = useId();
  const [notice, setNotice] = useState<DatabaseRepairNotice | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    invoke<DatabaseRepairNotice | null>('local_backup_repair_notice')
      .then((next) => { if (current && next?.at) setNotice(next); })
      // 读不到就不提示；体检卡片仍能看到同一份记录。
      .catch(() => {});
    return () => { current = false; };
  }, []);

  const dismiss = async (at: string) => {
    try {
      await invoke('local_backup_dismiss_repair', { at });
      setNotice(null);
    } catch (cause) {
      setError(errorText(cause, t('ledgerRepair.dismissFailed')));
    }
  };
  const openBackup = () => {
    requestBackupRestoreFocus();
    onOpenBackup();
  };

  return (
    <Disclosure open={notice !== null} ready={notice !== null}>{() => notice && (
      <section className="ledger-rebuilt-notice" aria-labelledby={titleId}>
        <span className="ledger-rebuilt-notice-icon" aria-hidden="true">
          <DatabaseBackup className="h-4 w-4" />
        </span>
        <div className="ledger-rebuilt-notice-body">
          <h2 className="ledger-rebuilt-notice-title" id={titleId}>{t('ledgerRepair.title')}</h2>
          <p>
            {t('ledgerRepair.summary', {
              at: formatLocalDateTime(notice.at, getLang(), 'full', notice.at),
              rows: formatNum(notice.rowsRecovered),
              loss: ledgerLossText(notice.rowsUnreadable),
            })}
            {notice.rowsUnreadable !== 0 && t('ledgerRepair.next')}
          </p>
          <p className="ledger-rebuilt-notice-file">
            {t('ledgerRepair.original')} <code>{notice.damagedCopy}</code>
          </p>
          <DisclosureNote role="alert">{error}</DisclosureNote>
          <div className="ledger-rebuilt-notice-actions">
            <button className="primary-inline" type="button" onClick={openBackup}>
              <RotateCcw className="h-4 w-4" />
              {t('ledgerRepair.restore')}
            </button>
            <button className="secondary-inline" type="button" onClick={() => void dismiss(notice.at)}>
              {t('ledgerRepair.dismiss')}
            </button>
          </div>
        </div>
      </section>
    )}</Disclosure>
  );
}
