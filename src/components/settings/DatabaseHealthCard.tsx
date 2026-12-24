import { useBusyAction } from '../../hooks/useBusyAction';
import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { LogOut, Stethoscope, Wrench } from 'lucide-react';
import { useT } from '../../i18n';
import { formatLocalDateTime, formatNum } from '../../utils/format';
import { SettingsActionRow, SettingsCard, SettingsGroup } from './SettingsPrimitives';
import { ActionLabel } from '../ActionLabel';
import { Disclosure, DisclosureNote } from '../Disclosure';

export interface DatabaseFileHealth {
  exists: boolean;
  ok: boolean;
  problems: string[];
  bytes: number;
  walBytes: number;
}

export interface DatabaseRepairNotice {
  at: string;
  automatic: boolean;
  rowsRecovered: number;
  rowsUnreadable: number;
  damagedCopy: string;
}

export interface DatabaseHealthReport {
  checkedAt: string;
  ok: boolean;
  ledger: DatabaseFileHealth;
  ledgerRows: number | null;
  gateway: DatabaseFileHealth;
  repairPending: boolean;
  lastRepair: DatabaseRepairNotice | null;
}

export interface DatabaseRepairOutcome {
  fixed: boolean;
  restartRequired: boolean;
  report: DatabaseHealthReport;
}

type Busy = 'check' | 'repair' | 'quit';


function megabytes(bytes: number) {
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

/**
 * 「数据与帮助」里的数据库体检：用 SQLite 自带的完整性检查看账本与网关记账是否损坏，
 * 损坏时先就地重建索引，不够再安排下次启动时把还能读出的行搬进新库（原文件保留）。
 */
export function DatabaseHealthCard() {
  const t = useT();
  const [report, setReport] = useState<DatabaseHealthReport | null>(null);
  const [outcome, setOutcome] = useState<DatabaseRepairOutcome | null>(null);
  const { busy, error, run } = useBusyAction<Busy>({ withNote: false });

  const check = () => run('check', async () => {
    setOutcome(null);
    setReport(await invoke<DatabaseHealthReport>('local_backup_db_check'));
  });

  const repair = () => run('repair', async () => {
    const next = await invoke<DatabaseRepairOutcome>('local_backup_db_repair');
    setOutcome(next);
    setReport(next.report);
  });

  const quit = () => run('quit', async () => {
    await invoke('local_backup_quit');
  });

  const problems = report ? [...report.ledger.problems, ...report.gateway.problems].slice(0, 5) : [];
  const last = report?.lastRepair ?? null;
  const pending = report?.repairPending || outcome?.restartRequired;
  return (
    <SettingsCard title={t('dbHealth.title')} description={t('dbHealth.description')}>
      <SettingsGroup>
        <DisclosureNote className="settings-project-note" role="status">
          {report && (report.ok
            ? t('dbHealth.ok', {
              rows: report.ledgerRows === null ? '—' : formatNum(report.ledgerRows),
              size: megabytes(report.ledger.bytes + report.ledger.walBytes),
            })
            : t('dbHealth.damaged', {
              which: [!report.ledger.ok && t('dbHealth.ledger'), !report.gateway.ok && t('dbHealth.gateway')].filter(Boolean).join(', '),
            }))}
        </DisclosureNote>
        <Disclosure open={problems.length > 0}>
          <ul className="settings-peer-list" aria-label={t('dbHealth.problems')}>
            {problems.map((problem, index) => (
              <li key={`${index}-${problem}`} className="settings-peer-meta">{problem}</li>
            ))}
          </ul>
        </Disclosure>
        <DisclosureNote className="settings-project-note" role="status">{outcome?.fixed && t('dbHealth.fixed')}</DisclosureNote>
        <DisclosureNote className="settings-project-note" role="status">{pending && t('dbHealth.pending')}</DisclosureNote>
        <DisclosureNote className="settings-project-note">
          {last && t(last.automatic ? 'dbHealth.lastAutomatic' : 'dbHealth.lastManual', {
            at: formatLocalDateTime(last.at),
            rows: formatNum(last.rowsRecovered),
            lost: formatNum(last.rowsUnreadable),
            path: last.damagedCopy,
          })}
        </DisclosureNote>
        <DisclosureNote className="settings-project-note" role="alert">{error}</DisclosureNote>
        <SettingsActionRow busy={busy !== null}>
          <button className="secondary-inline" type="button" onClick={() => void check()} disabled={busy !== null}>
            <ActionLabel icon={Stethoscope} now={busy === 'check' && { text: t('dbHealth.checking') }}>{t('dbHealth.check')}</ActionLabel>
          </button>
          {report && !report.ok && !pending && (
            <button className="primary-inline" type="button" onClick={() => void repair()} disabled={busy !== null}>
              <ActionLabel icon={Wrench} now={busy === 'repair' && { text: t('dbHealth.repairing') }}>{t('dbHealth.repair')}</ActionLabel>
            </button>
          )}
          {pending && (
            <button className="primary-inline" type="button" onClick={() => void quit()} disabled={busy !== null}>
              <LogOut className="h-4 w-4" />
              {t('backup.quit')}
            </button>
          )}
        </SettingsActionRow>
      </SettingsGroup>
    </SettingsCard>
  );
}
