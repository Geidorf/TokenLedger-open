import { userFacingErrorText } from '../../utils/errorText';
import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Download, RefreshCw, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '../ConfirmDialog';
import { formatNum } from '../../utils/format';
import { DisclosurePanel, SettingsActionRow, SettingsCard, SettingsGroup } from './SettingsPrimitives';
import { t, useT } from '../../i18n';

export interface ExternalLedgerImportCounts {
  lines: number;
  imported: number;
  invalid: number;
  zeroTokens: number;
  rejected: number;
  otherComputer: number;
  repeated: number;
}

export interface ExternalLedgerImportMeta {
  importedAt: string;
  counts: ExternalLedgerImportCounts;
  earliest: string | null;
  latest: string | null;
  duplicateOfGateway: number;
  matchedScans: number;
  held: number;
}

export interface ExternalLedgerImportStatus {
  sourceFound: boolean;
  usageFound: boolean;
  usageBytes: number | null;
  usageModifiedAt: string | null;
  imported: boolean;
  lastImport: ExternalLedgerImportMeta | null;
}

function day(value: string | null | undefined) {
  return value ? value.slice(0, 10) : '—';
}


/**
 * 一句话说明导入结果：导入了多少、与本机日志重合多少、有多少因无法确定而未合并。
 *
 * 分句在词表里各占一条，由这里拼装；连词与句末标点也走词表（中文用 `；` 与 `。`，
 * 英文用 `; ` 与 `.`），否则英文界面会得到一长串中文标点。
 */
export function externalLedgerImportSummary(meta: ExternalLedgerImportMeta): string {
  const parts = [t('externalLedger.summary.head', {
    count: formatNum(meta.counts.imported),
    from: day(meta.earliest),
    to: day(meta.latest),
  })];
  if (meta.matchedScans > 0) parts.push(t('externalLedger.summary.matched', { count: formatNum(meta.matchedScans) }));
  if (meta.duplicateOfGateway > 0) parts.push(t('externalLedger.summary.gateway', { count: formatNum(meta.duplicateOfGateway) }));
  if (meta.held > 0) parts.push(t('externalLedger.summary.held', { count: formatNum(meta.held) }));
  return t('externalLedger.summary.tail', { parts: parts.join(t('externalLedger.summary.separator')) });
}

/**
 * 「数据与帮助」里的外部账本用量导入。只读该账本的 usage.jsonl，
 * 不写它的任何文件；再次导入会替换上一次导入。
 */
export function ExternalLedgerImportCard() {
  const translate = useT();
  const [status, setStatus] = useState<ExternalLedgerImportStatus | null>(null);
  const [busy, setBusy] = useState<'import' | 'clear' | null>(null);
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await invoke<ExternalLedgerImportStatus>('external_ledger_import_status'));
      setError('');
    } catch (cause) {
      setError(userFacingErrorText(cause));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (action: 'import' | 'clear') => {
    if (busy) return;
    setBusy(action);
    setError('');
    try {
      await invoke(action === 'import' ? 'external_ledger_import_run' : 'external_ledger_import_clear');
    } catch (cause) {
      setError(userFacingErrorText(cause));
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const meta = status?.lastImport ?? null;
  const canImport = status?.usageFound === true;
  return (
    <SettingsCard title={translate('externalLedger.title')}>
      <SettingsGroup>
        {status && !status.usageFound && (
          <p className="settings-project-note" role="status">
            {status.sourceFound ? translate('externalLedger.noUsage') : translate('externalLedger.notFound')}
          </p>
        )}
        {meta && <p className="settings-project-note" role="status">{externalLedgerImportSummary(meta)}</p>}
        {error && <p className="settings-project-note" role="alert">{error}</p>}
        <SettingsActionRow busy={busy !== null}>
          <button
            className="primary-inline"
            type="button"
            onClick={() => void run('import')}
            disabled={!canImport || busy !== null}
            aria-busy={busy === 'import' || undefined}
          >
            {busy === 'import' ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {busy === 'import' ? translate('externalLedger.importing') : status?.imported ? translate('externalLedger.reimport') : translate('externalLedger.import')}
          </button>
          {status?.imported && (
            <button
              className="secondary-inline"
              type="button"
              onClick={() => setConfirmClear(true)}
              disabled={busy !== null}
              aria-busy={busy === 'clear' || undefined}
            >
              <Trash2 className="h-4 w-4" />
              {translate('externalLedger.remove')}
            </button>
          )}
        </SettingsActionRow>
        <DisclosurePanel title={translate('externalLedger.details')}>
          <div className="settings-project-copy">
            <ul>
              <li>{translate('externalLedger.scope.read')}</li>
              <li>{translate('externalLedger.scope.fields')}</li>
              <li>{translate('externalLedger.scope.dedup')}</li>
              <li>{translate('externalLedger.scope.sync')}</li>
            </ul>
          </div>
        </DisclosurePanel>
      </SettingsGroup>
      {confirmClear && (
        <ConfirmDialog
          title={translate('externalLedger.clearTitle')}
          description={translate('externalLedger.clearDescription')}
          confirmLabel={translate('externalLedger.clearConfirm')}
          cancelLabel={translate('ui.cancel')}
          tone="danger"
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            setConfirmClear(false);
            void run('clear');
          }}
        />
      )}
    </SettingsCard>
  );
}
