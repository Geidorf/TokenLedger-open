import { t, useLang } from '../../i18n';
import { ExternalLedgerImportCard } from './ExternalLedgerImportCard';
import { LocalBackupCard } from './LocalBackupCard';
import { PeerSharedUsageCard } from './PeerSharedUsageCard';
import { PeerSyncCard } from './PeerSyncCard';
import { SettingsSection } from './SettingsPrimitives';

/**
 * 「备份与同步」：不经云端账户就能做的备份、恢复与几种文件级同步（评审 I11）。
 * 原来排在「数据与帮助」中段，和数据库体检、清理混在一起；卡片本身没有改。
 *
 * 每张卡的 id 是稳定的卡片锚点，登记在 `settingsNavigation.ts` 的 `SETTINGS_ITEM_SECTIONS`。
 */
export function BackupSyncSection({ isActive }: { /** 分区是否当前可见；隐藏时清理密码草稿。 */ isActive?: boolean }) {
  useLang();
  return (
    <SettingsSection id="backup" title={t('backupSync.section.title')}>
      <div id="settings-local-backup" tabIndex={-1}>
        <LocalBackupCard isActive={isActive} />
      </div>
      <div id="settings-webdav-sync" tabIndex={-1}>
        <PeerSyncCard isActive={isActive} />
      </div>
      <div id="settings-peer-usage" tabIndex={-1}>
        <PeerSharedUsageCard />
      </div>
      <div id="settings-external-ledger" tabIndex={-1}>
        <ExternalLedgerImportCard />
      </div>
    </SettingsSection>
  );
}
